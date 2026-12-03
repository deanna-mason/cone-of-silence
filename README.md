# 🕵️ Cone of Silence

An invite-only call lobby and podcast studio, styled like a 1960s spy dossier.
No accounts: access is a token in a link. End-to-end encrypted WebRTC rooms
(up to four), a podcast mode where each host records locally at full quality,
and a darkroom that develops the episode on the host's own machine.

A session runs end to end without the server seeing content. A host token
lets you create a room; the room's encryption secret rides the URL fragment,
so signaling and the TURN relay carry ciphertext only. In podcast mode each
host records their own camera and mic locally and ships the take over the
call's data channel. The call is the sync signal, never the recording.

**Live:** https://www.coneofsilence.app · **Stack:** Next.js + Tailwind (Vercel),
Express + WebSockets (DigitalOcean). No database: the server keeps one JSON
file of hashed tokens.

## Access

- **Host token** (`/#create=<token>`): lets a browser create rooms.
- **Studio pass**: a single-use studio invite (`/#studio=<invite>&r=<roomId>&s=<secret>`)
  is redeemed once for a durable pass and the studio's room keys.
- The operator mints, revokes and purges both on `/admin`.

## Pages

| Route | Page |
| --- | --- |
| `/` | Lobby: host token gates room creation |
| `/room` | E2EE WebRTC call (up to four), podcast recording mode |
| `/studio` | The standing studio room, for studio-pass holders |
| `/admin` | Operator console: host tokens, studio setup and invites |
| `/privacy` | What the server can and cannot see |

## Server API (`server/`)

| Endpoints | Purpose |
| --- | --- |
| `POST /tokens/verify` | Lobby token check |
| `POST /tokens/redeem` | Swap a studio invite for a studio pass |
| `GET·POST·PATCH·DELETE /admin/tokens[/:id]` | Token CRUD (operator secret) |
| `WS /ws` | Call signaling |

Every endpoint validates its input and fails **closed** (store down means 503,
never a silent grant).

## Privacy

- No accounts, no analytics, no cookies. Tokens are stored as hashes.
- The server records nothing: takes are saved to a folder you choose.
- Calls try a direct P2P path first and fall back to a TURN relay on hostile
  networks. The relay logs IP addresses and traffic volume
  ([details](docs/security-model.md)).

## Design decisions

- **End-to-end encrypted.** The room secret rides the URL fragment and never
  reaches the server; frames are encrypted client-side, so signaling and TURN
  carry ciphertext only ([threat model](docs/security-model.md)).
- **Fail closed.** Every endpoint validates its input; store down means 503,
  never a silent grant.
- **Theme follows the OS, until you say otherwise.** One set of semantic CSS
  variables flips light and dark, and a DAY / NIGHT toggle in the nav overrides
  the OS in either direction. The choice is a `data-theme` attribute on `<html>`
  restored before first paint; no component ever branches on theme.
- **The room grid is a deliberate no-scroll 2×2.** Every face stays visible on
  a phone at once, tiles sized in `dvh` — chosen over a stacked scrolling
  mobile layout. An intentional constraint the layout is built around, not a
  missing breakpoint.

## Hardest parts

- **Four-way WebRTC.** Mesh negotiation, ICE restarts after network flips,
  and proving relay fallback on real cellular — debugged live on the droplet.
- **The synced podcast take.** Each browser records locally, then swaps
  tracks over the call's data channel into a folder you choose; making that survive a
  mid-take refresh took several drill-and-fix rounds.
- **Audio truth-finding.** Chasing an echo report through mute paths and
  transmit audits before it could be pinned as a playback loop, not a leak.

## Run locally

**Required to start:** Node 22 and a 16-char `ADMIN_SECRET`;
[`server/env.example`](server/env.example) carries the one-liner that generates one.

Copy the env examples and fill them in: [`env.example`](env.example)
(frontend) and [`server/env.example`](server/env.example) (server).

```bash
# terminal 1 — server (repo root)
cd server && cp env.example .env && npm i && npm run dev   # API + ws :8787

# terminal 2 — web (repo root)
npm i && npm run dev                                       # frontend :3000
```

Darkroom (episode post, runs locally on the podcast Mac): needs node, ffmpeg with arnndn, and the rnnoise model at server/models/std.rnnn — `npm run darkroom -- --vault <Tape Vault>`. The episode mp4 is edge to edge by default (two 958×1080 panes, 4px cream divider, no badge; geometry in `lib/podcast/episodeGeometry.mjs`, the same numbers the room previews while rolling); `--frame humanym-badge` restores the older badge template, which also needs the playwright headless Chrome.

## Tests

```bash
npm test                       # root: vitest (frontend units + darkroom)
npm --prefix server test       # server: vitest (API, token store, ws)
npm run test:all               # both, one command
```

`e2e/*.js` are manual, macOS-bound headless-Chrome scripts (real WebRTC
calls, real ffmpeg for the darkroom) — not part of any automated suite; each file's header
comment has its run instructions.

## Docs

- [`docs/security-model.md`](docs/security-model.md) — threat model and
  fail-closed guarantees
- [`docs/drills/`](docs/drills) — live-call and podcast-take drill reports
- [`deploy/RUNBOOK.md`](deploy/RUNBOOK.md) — droplet deploy and operations
