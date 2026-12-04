# Cone of Silence

An invite-only, end-to-end encrypted video call room and podcast studio, styled like a 1960s spy dossier.

![The Cone of Silence lobby: a case-file card with an invite-link field](docs/images/lobby.jpg)

**Live:** https://www.coneofsilence.app (creating a room needs an invite)

## What it does

- **Encrypted calls for up to four people.** Peer-to-peer WebRTC, with each media frame encrypted in the browser
  (AES-GCM) before it leaves. The server relays signaling and TURN traffic but only ever carries ciphertext.
- **Podcast mode.** Each host records their own camera and mic locally at full quality, then sends the take to the
  other host over the call's encrypted data channel. The call is the sync signal, never the recording.
- **Darkroom.** A Node + ffmpeg script develops the two takes into one finished episode video, on the host's own
  machine.
- **A standing studio.** Studio-pass holders get a one-click Enter Studio button into the same private room every
  time, even when it's empty. The podcast tools appear there.
- **Screen sharing,** including tab audio, encrypted like the rest of the call.
- **No accounts.** Access is a token in a link: a host token lets a browser open new rooms, and a single-use studio
  invite is swapped once for a studio pass. An operator console mints, relabels, revokes and purges both.
- **Day and night themes** that follow the OS until you pick one.

## How it works

A session runs end to end without the server ever seeing content. A host token lets you create a room; the room's
encryption secret rides the URL fragment (the part after `#`, which browsers never send to a server), so signaling
and the TURN relay carry ciphertext only. Calls try a direct peer-to-peer path first and fall back to a TURN relay
on hostile networks such as cellular.

| Piece | Runs on | Job |
| --- | --- | --- |
| Next.js frontend | Vercel | Lobby, call room, podcast recorder, studio, admin console, privacy page |
| Express + `ws` server | DigitalOcean droplet, behind Caddy | Signaling and access tokens |
| coturn | Same droplet | TURN relay for calls that can't connect directly; keeps no log |

There is no database: the server keeps one JSON file of hashed tokens.

### Access

- **Host token** (`/#create=<token>`): lets a browser create rooms.
- **Studio pass**: a single-use studio invite (`/#studio=<invite>&r=<roomId>&s=<secret>`) is redeemed once for a
  durable pass and the studio's room keys.
- The operator mints, revokes and purges both on `/admin`.

### Pages

| Route | Page |
| --- | --- |
| `/` | Lobby: Enter Studio, Initiate Contact (host token), or paste an invite |
| `/room` | E2EE WebRTC call (up to four), podcast recording mode in the studio |
| `/studio` | The standing studio, for studio-pass holders |
| `/admin` | Operator console: host tokens, studio setup and invites |
| `/privacy` | What the server can and cannot see |

### Server API (`server/`)

| Endpoints | Purpose |
| --- | --- |
| `POST /tokens/verify` | Lobby token check |
| `POST /tokens/redeem` | Swap a studio invite for a studio pass |
| `GET·POST·PATCH·DELETE /admin/tokens[/:id]` | Token CRUD (operator secret) |
| `WS /ws` | Call signaling |

Every endpoint validates its input and fails **closed** (store down ⇒ 503, never a silent grant), with lockouts on
repeated failures.

### Class-era sketches

The first version (built for class) had accounts, server-side audio enhancement and a Supabase database. Those were
removed afterwards to shrink the attack surface; the original sketches are kept in
[`docs/sketches/archive/`](docs/sketches/archive).

![Original Supabase schema sketch](docs/sketches/archive/schema.jpg)
![Original account page wireframe](docs/sketches/archive/wireframe-account.jpg)
![Original studio page wireframe](docs/sketches/archive/wireframe-studio.jpg)

## Tech stack

- **Frontend:** Next.js, React, TypeScript, Tailwind CSS v4, deployed on Vercel
- **Server:** Node 22, Express, [`ws`](https://github.com/websockets/ws) (signaling socket)
- **Media:** WebRTC with encoded-frame transforms, Web Crypto (AES-GCM), MediaRecorder, the File System Access API,
  ffmpeg with RNNoise (darkroom, local only)
- **Infrastructure:** DigitalOcean droplet, Caddy, coturn, systemd
- **Quality:** Vitest, Testing Library, ESLint, TypeScript checks, GitHub Actions CI

## Key decisions

- **End-to-end encrypted.** The room secret rides the URL fragment and never reaches the server; frames are
  encrypted client-side, so signaling and TURN carry ciphertext only. See the
  [threat model](docs/security-model.md), which separates real guarantees from defense-in-depth and accepted risks.
- **No accounts, no PII.** No sign-up, no analytics, no cookies. Tokens are stored as hashes, the server records
  nothing, and podcast takes are saved to a folder you choose. The TURN relay's logging is off, because its session
  lines would be a call history.
- **Fail closed.** Every endpoint validates its input; store down means 503, never a silent grant.
- **Split hosting.** Next.js on Vercel for the frontend; Express on a droplet because call signaling needs a
  long-lived socket, which doesn't fit serverless.
- **Theme follows the OS, until you say otherwise.** One set of semantic CSS variables flips light and dark, and a
  DAY / NIGHT toggle overrides the OS in either direction. The choice is a `data-theme` attribute on `<html>`
  restored before first paint; no component ever branches on theme.
- **The room grid is a deliberate no-scroll 2×2.** Every face stays visible on a phone at once, with tiles sized in
  `dvh`. This was chosen over a stacked, scrolling mobile layout.

## Hardest parts

- **Four-way WebRTC.** Mesh negotiation, ICE restarts after network flips, and proving relay fallback on real
  cellular — debugged live on the droplet.
- **The synced podcast take.** Each browser records locally, then swaps tracks over the call's data channel into a
  folder you choose; making that survive a mid-take refresh took several drill-and-fix rounds.
- **Audio truth-finding.** Chasing an echo report through mute paths and transmit audits before it could be pinned
  as a playback loop, not a leak.

## How I built it with AI agents

I built Cone of Silence by directing Claude Code, working from a written design and a phased plan (media
foundations → signaling → accounts and hosting → TURN relay, mesh and resilience → podcast recording, episode
exchange, darkroom → end-to-end encryption), followed by a post-class redesign that removed accounts and the
database. The phase labels still show up in code comments (`Phase 4B`, `Phase 5D`, …). Work happened on feature
branches, gated by CI, and most commits carry a `Co-Authored-By: Claude` trailer.

Agent-written code was not trusted until it worked on real calls. The [drill reports](docs/drills) record live
multi-person tests on real networks: what broke, the fix, and the re-drill that proved it.

## Run locally

**Required to start:** Node 22 and a 16-character `ADMIN_SECRET` —
[`server/env.example`](server/env.example) carries the one-liner that generates one.

Copy the env examples and fill them in: [`env.example`](env.example) (frontend) and
[`server/env.example`](server/env.example) (server).

```bash
# terminal 1 — server (repo root)
cd server && cp env.example .env && npm i && npm run dev   # API + ws :8787

# terminal 2 — web (repo root)
cp env.example .env.local && npm i && npm run dev           # frontend :3000
```

**Darkroom (episode post):** the podcast Mac needs Node, ffmpeg with `arnndn`, and the RNNoise model at
`server/models/std.rnnn`, then `npm run darkroom -- --vault <Tape Vault>`. The episode MP4 is edge to edge by
default (two 958×1080 panes, 4px cream divider; geometry in `lib/podcast/episodeGeometry.mjs`, the same numbers the
room previews while rolling). `--frame humanym-badge` restores the older badge template, which also needs
Playwright's headless Chrome.

## Tests

```bash
npm test                       # root: vitest (frontend units + darkroom)
npm --prefix server test       # server: vitest (API, token store, ws)
npm run test:all               # both, one command
```

**1,130 Vitest tests pass:** 1,004 in the frontend and darkroom suite and 126 in the server suite. GitHub Actions
runs lint, typecheck and both suites on every push and pull request.

`e2e/*.js` are manual, macOS-bound headless-Chrome scripts (real WebRTC calls, real ffmpeg for the darkroom), not
part of any automated suite; each file's header comment has its run instructions.

## Docs

- [`docs/security-model.md`](docs/security-model.md) — threat model and fail-closed guarantees
- [`docs/drills/`](docs/drills) — live-call and podcast-take drill reports
- [`deploy/RUNBOOK.md`](deploy/RUNBOOK.md) — droplet deploy and operations

## License

[MIT](LICENSE) © 2026 Deanna Mason

Built during my M.S. in Software Development at Utah Tech University.
