# Cone of Silence — Server Deploy Runbook

The server tier (Express + WebSocket signaling + the token file) runs on a single
DigitalOcean droplet behind Caddy (automatic Let's Encrypt TLS) at
**api.coneofsilence.app**. The frontend stays on Vercel. This file is enough to
rebuild the box from scratch.

## Encryption

E2EE: media frames and episode chunks are AES-GCM under keys derived from the never-sent URL-fragment secret; the droplet relays ciphertext only.

## The box

| Item | Value |
| --- | --- |
| Provider | DigitalOcean (paid directly, ~$6/mo — decided 2026-07-15) |
| Region | SFO3 |
| Image | Ubuntu 24.04 LTS x64 |
| Size | Basic Regular $6/mo — 1 GB RAM / 1 vCPU / 25 GB SSD + 2 GB swapfile |
| Hostname | cone-of-silence |
| Public IPv4 | <server-ip> |
| SSH | `ssh <user>@<server-ip>` |

## DNS (Squarespace → Domains → coneofsilence.app → DNS)

| Host | Type | Data | TTL |
| --- | --- | --- | --- |
| api | A | <server-ip> | 30 min |
| turn | A | <server-ip> | 30 min |
| @ | A | 76.76.21.21 (Vercel) | 30 min |
| www | CNAME | cname.vercel-dns.com | 30 min |

Vercel treats **www.coneofsilence.app as the primary** frontend domain; the
apex 308-redirects to it. Both origins are in ALLOWED_ORIGINS.

`.app` is HSTS-preloaded: HTTPS-only by design; Caddy handles certs + the
80→443 redirect.

## Rebuild from scratch

1. Create droplet as above; add your SSH key.
2. `scp deploy/provision.sh root@<IP>: && ssh root@<IP> 'bash provision.sh'`
   — installs Node 22 (NodeSource), Caddy 2 (official repo), rsync, coturn,
   ufw (22/80/443, plus 3478 udp/tcp and 49160–49200/udp for TURN), 2 GB swap,
   creates system user `cos` and `/opt/cone-of-silence/{server,data}`.
3. Create `/opt/cone-of-silence/server/.env` (mode 600, owner cos) with:
   `ADMIN_SECRET` (from the password manager), plus:
   `TOKEN_FILE=/opt/cone-of-silence/data/tokens.json` (outside `server/`, so
   deploys never touch it),
   `ALLOWED_ORIGINS=https://coneofsilence.app,https://www.coneofsilence.app,https://cone-of-silence.vercel.app,http://localhost:3000`,
   `PORT=8787`, `HOST=127.0.0.1` (only Caddy can reach the port),
   `TURN_SECRET` (from password manager; generate with `openssl rand -hex 32`),
   `TURN_URLS=turn:turn.coneofsilence.app:3478?transport=udp,turn:turn.coneofsilence.app:3478?transport=tcp`
   (optional `TURN_TTL_SECONDS`, default 43200).
   Secrets are typed onto the box only — never committed.
4. `bash deploy/deploy.sh <IP>` — rsyncs `server/` + `lib/webrtc/protocol.ts`
   (the ws handler imports it at `../../../lib/webrtc/protocol.js`, so it must
   land at `/opt/cone-of-silence/lib/webrtc/protocol.ts`), chowns, `npm ci`
   as `cos`, restarts the service. Also writes `/etc/turnserver.conf`
   (committed template + `TURN_SECRET` appended from `.env`), restarts
   coturn.
5. `scp deploy/cone-server.service root@<IP>:/tmp/ && scp deploy/Caddyfile root@<IP>:/tmp/`
   then on the box: move them to `/etc/systemd/system/` and
   `/etc/caddy/Caddyfile`, `systemctl daemon-reload`,
   `systemctl enable --now cone-server`, `systemctl reload caddy`.
6. Verify: `journalctl -u cone-server -n 5` shows "listening on 127.0.0.1:8787", and
   from anywhere:
   `curl -s https://api.coneofsilence.app/tokens/verify -X POST -H 'Content-Type: application/json' -d '{"token":"nope"}'`
   → `{"valid":false,"reason":"invalid"}` (proves DNS+TLS+Caddy+Node+token file).

## Routine deploy (after code changes)

```bash
bash deploy/deploy.sh <server-ip>
```

Before every deploy, check `TOKEN_FILE` is set in `/opt/cone-of-silence/server/.env`
and points at `/opt/cone-of-silence/data/tokens.json` (see "The token file").

## The token file

All server state is `/opt/cone-of-silence/data/tokens.json` (owner `cos`; the server keeps it mode 600 in a 700
directory): hashed tokens with their kind, label, the day each was made and
whether it is revoked or used. No plaintext tokens, no content, no record of
when tokens are used. Back it up before risky changes: `cp tokens.json tokens.json.bak`.
Files written before 2026-12 also held usage timestamps and an event log; the
server rewrites such a file in the new shape the first time it starts, but any
`.bak` copy made before then still holds that data, so delete old backups once
the new server is running. Losing it
revokes everyone (hosts and studio guests need new tokens). A lost or
mis-pathed `tokens.json` (e.g. `TOKEN_FILE` unset, so the server starts on an
empty file elsewhere) makes every pass and host token verify as inactive, and
every browser then burns its pass AND unpins the studio on its next lobby
visit, the host's included. Check `TOKEN_FILE` is set before any deploy. Rooms live in
memory only, so a restart drops live calls.

## TURN verification

On the box (uses the real secret, exercises allocate → relay):

    SECRET=$(grep '^TURN_SECRET=' /opt/cone-of-silence/server/.env | cut -d= -f2-)
    turnutils_uclient -y -W "$SECRET" 127.0.0.1

Expected: allocation and authentication succeed ("Total transmit time" stats), but relayed echo data is intentionally dropped by denied-peer-ip (100% lost packets = the loopback guardrail working).
Negative check (stale/bogus creds must be REJECTED):

    turnutils_uclient -y -u bogus -w bogus 127.0.0.1

Expected: 401/allocation failure. From a browser: open a room with
`?forceTurn=1` — the call must still connect (relay-only), and
`chrome://webrtc-internals` shows the selected candidate pair type `relay`.
Note: `?forceTurn=1` does not survive a page refresh (fragment re-entry
drops the query string) — re-append it to the URL after any refresh.
Health: `systemctl is-active coturn` alongside the existing checks.
Episode exchange over a relayed call moves ~3 GB through coturn per episode (DTLS-encrypted, never stored) — ≈3‰ of the droplet's monthly transfer budget.

## Retire Supabase (one-time, in this order)

- [ ] Edit `/opt/cone-of-silence/server/.env`: remove `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `TOKEN_STORE`, `UPLOAD_DIR`, `RNNOISE_MODEL`; add `TOKEN_FILE=/opt/cone-of-silence/data/tokens.json`. Create the data dir: `install -d -m 700 -o cos -g cos /opt/cone-of-silence/data`.
- [ ] Run `deploy.sh` (restarts the server).
- [ ] Verify (step 6 above) and check `journalctl -u cone-server -n 5`.
- [ ] Merge the PR to `main` so Vercel deploys the new frontend. The old site's login is dead until then, so do this within minutes of the server verify above.
- [ ] Only now mint on /admin: a host token for the host, and the co-host's invite. Fresh start (chosen 2026-12-04): in the host's browser use **Set up a studio** (new room keys plus a pass for this browser), then mint the co-host a new studio invite. (**Get a pass for this browser** is only for keeping an already-pinned studio's keys.) Old tokens do not carry over, and tokens minted before `TOKEN_FILE` is set would land in a different file.
- [ ] Remove the old keepalive and data: `rm -f /etc/cron.d/cos-keepalive /opt/cone-of-silence/keepalive.sh`; `rm -rf /opt/cone-of-silence/uploads /opt/cone-of-silence/models`; `apt-get remove ffmpeg`.
- [ ] Last: pause or delete the Supabase project, and drop its keys from the password manager.

## Lost device

Someone's laptop is gone and it held studio keys (pinned studio room) and a studio pass.

1. On /admin, **Set up a studio** (makes new room keys).
2. In the Studio section, **revoke** the old studio passes and any unused old
   invites. Set up a studio does not revoke them automatically.
3. Mint fresh invites and send them. Each is single-use; the old link's keys
   no longer match a live room.

## Revoke someone

Revoke their pass or host token on /admin. Their browser burns it on its next
lobby visit. If they may still hold the studio keys, do the lost-device
procedure above.

## Logs

coturn logging is off (`log-file=/dev/null` + `no-stdout-log` in
`deploy/turnserver.conf`): its session lines would be a call history. To debug a
call, temporarily replace those two lines on the box with `log-file=stdout` and
`verbose`, `systemctl restart coturn`, watch `journalctl -u coturn -f`, then
redeploy to turn it back off. After the first deploy with logging off, delete
leftovers: `rm -f /var/log/turn_*.log /var/tmp/turn_*.log` (old syslog/journal
lines age out on their own). `journalctl -u cone-server`
holds app logs; tokens arrive in request bodies, not URLs.

## Vercel (frontend) env — set BEFORE pushing frontend changes that need them

- `NEXT_PUBLIC_API_URL=https://api.coneofsilence.app`
- `NEXT_PUBLIC_SIGNALING_URL=wss://api.coneofsilence.app/ws`

## Known limitations

- Server logs: `journalctl -u cone-server -f`. Caddy/TLS logs:
  `journalctl -u caddy -f`.
