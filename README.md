# Cone of Silence

An invite-only, end-to-end encrypted video call room and podcast studio, styled like a 1960s spy dossier.

![The Cone of Silence lobby: a case-file card with an invite-link field](docs/images/lobby.jpg)

**Live:** https://www.coneofsilence.app (creating a room needs an invite)

## What it does

- **Encrypted calls for up to four people.** Peer-to-peer WebRTC, with each media frame encrypted in the browser
  (AES-GCM) before it leaves. The server relays signaling and TURN traffic but only ever carries ciphertext.
- **Podcast mode.** Each host records their own camera and mic locally at full quality, then sends the take to the
  other host over the call's encrypted data channel. The call is the sync signal, never the recording.
- **Darkroom.** A Node + ffmpeg script develops the two takes into one finished episode video.
- **Studio.** Upload a recording and a server-side ffmpeg chain enhances it (denoise → de-ess → compress → EQ →
  loudness), so every listener hears the same result regardless of their browser.
- **Screen sharing,** including tab audio, encrypted like the rest of the call.
- **Invite-only, zero-PII accounts.** An account is a codename and a bcrypt hash. An operator console mints,
  relabels, revokes and purges invite tokens.
- **Day and night themes** that follow the OS until you pick one.

## How it works

A session runs end to end without the server ever seeing content. An invite token gets you an account and a room;
the room's encryption secret rides the URL fragment (the part after `#`, which browsers never send to a server), so
signaling and the TURN relay carry ciphertext only. Calls try a direct peer-to-peer path first and fall back to a
TURN relay on hostile networks such as cellular.

| Piece | Runs on | Job |
| --- | --- | --- |
| Next.js frontend | Vercel | Lobby, call room, podcast recorder, Studio, admin console |
| Express + `ws` server | DigitalOcean droplet, behind Caddy | Signaling, accounts, invite tokens, Studio uploads and the ffmpeg chain |
| coturn | Same droplet | TURN relay for calls that can't connect directly |
| Supabase Postgres | Supabase | Users, sessions, recordings, invite tokens and their audit events |

### Pages

| Route | Page |
| --- | --- |
| `/` | Lobby — invite-token check gates room creation |
| `/room` | E2EE WebRTC call (up to four) · podcast recording mode |
| `/account` | Invite-only register / login (codename + passphrase only) |
| `/studio` | Upload → watch it process → listen, download, or burn |
| `/admin` | Operator console: mint / relabel / revoke / purge invite tokens |

### Server API (`server/`)

| Endpoints | Purpose |
| --- | --- |
| `POST /tokens/verify` | Lobby token check |
| `POST /auth/signup·login·logout`, `GET /auth/me` | Accounts + bearer sessions |
| `POST·GET·DELETE /studio/recordings[/:id]` + artifact routes | Upload / list / fetch / burn recordings |
| `GET·POST·PATCH·DELETE /admin/tokens[/:id]` | Full token CRUD (operator secret) |
| `WS /ws` | Call signaling |

Everything is validated before touching the database and fails **closed** (store down ⇒ 503, never a silent grant).
Constant-time login, lockouts on repeated failures, 1 GiB/file + 2 GiB/user upload caps, owner-scoped 404s.

### Schema

![Hand-drawn schema of the five tables](docs/sketches/schema.jpg)

`users 1—N sessions`, `users 1—N recordings`, `creation_tokens 1—N token_events`. Migrations live in
`supabase/migrations/`. Row-level security is on with zero policies, so only the server's service-role key can read
anything.

### Wireframes

![Account page wireframe](docs/sketches/wireframe-account.jpg)
![Studio page wireframe](docs/sketches/wireframe-studio.jpg)

## Tech stack

- **Frontend:** Next.js, React, TypeScript, Tailwind CSS v4, deployed on Vercel
- **Server:** Node 22, Express, [`ws`](https://github.com/websockets/ws) (signaling socket),
  [`multer`](https://github.com/expressjs/multer) (Studio uploads; the 1 GiB cap is enforced in the parser, so an
  oversized upload is rejected mid-stream), [`bcryptjs`](https://github.com/dcodeIO/bcrypt.js) (passphrase hashing)
- **Media:** WebRTC with encoded-frame transforms, Web Crypto (AES-GCM), MediaRecorder, OPFS, ffmpeg with RNNoise
- **Data:** Supabase Postgres
- **Infrastructure:** DigitalOcean droplet, Caddy, coturn, systemd
- **Quality:** Vitest, Testing Library, ESLint, TypeScript checks, GitHub Actions CI

## Key decisions

- **End-to-end encrypted.** The room secret rides the URL fragment and never reaches the server; frames are
  encrypted client-side, so signaling and TURN carry ciphertext only. See the
  [threat model](docs/security-model.md), which separates real guarantees from defense-in-depth and accepted risks.
- **No PII.** An account is a codename + bcrypt hash. Tokens are stored as hashes. Uploads live on hardware I
  control; the raw file is deleted once the enhanced version exists, and burning removes everything.
- **Fail closed.** Every endpoint validates before touching the database; store down means 503, never a silent
  grant.
- **Split hosting.** Next.js on Vercel for the frontend; Express on a droplet because call signaling needs a
  long-lived socket and audio enhancement needs real ffmpeg, and neither fits serverless.
- **Enhancement is server-side.** The ffmpeg chain runs on hardware I control so every listener gets the same
  result, regardless of their browser.
- **Theme follows the OS, until you say otherwise.** One set of semantic CSS variables flips light and dark, and a
  DAY / NIGHT toggle overrides the OS in either direction. The choice is a `data-theme` attribute on `<html>`
  restored before first paint; no component ever branches on theme.
- **The room grid is a deliberate no-scroll 2×2.** Every face stays visible on a phone at once, with tiles sized in
  `dvh`. This was chosen over a stacked, scrolling mobile layout.

## Hardest parts

- **Four-way WebRTC.** Mesh negotiation, ICE restarts after network flips, and proving relay fallback on real
  cellular — debugged live on the droplet.
- **The synced podcast take.** Each browser records locally, then swaps tracks over the call's data channel into
  OPFS; making that survive a mid-take refresh took several drill-and-fix rounds.
- **Audio truth-finding.** Chasing an echo report through mute paths and transmit audits before it could be pinned
  as a playback loop, not a leak.

## How I built it with AI agents

I built Cone of Silence by directing Claude Code, working from a written design and a phased plan (media
foundations → signaling → accounts and hosting → TURN relay, mesh and resilience → podcast recording, episode
exchange, darkroom → end-to-end encryption). The phase labels still show up in code comments (`Phase 4B`,
`Phase 5D`, …). Work happened on feature branches, gated by CI, and about two-thirds of the 370+ commits carry a
`Co-Authored-By: Claude` trailer.

Agent-written code was not trusted until it worked on real calls. The [drill reports](docs/drills) record live
multi-person tests on real networks: what broke, the fix, and the re-drill that proved it.

## Run locally

**Required to start:** Node 22, and a Supabase project. The server exits on boot without `SUPABASE_URL` and
`SUPABASE_SERVICE_ROLE_KEY`, or without a 16-character `ADMIN_SECRET` — [`server/env.example`](server/env.example)
carries the one-liner that generates one. A fresh database is `supabase db push`.

**Only for Studio's enhancement pass:** [ffmpeg](https://ffmpeg.org) built with the `arnndn` filter, plus its
RNNoise model, and `RNNOISE_MODEL` + `UPLOAD_DIR` in `server/.env`. Everything else — lobby, calls, accounts,
podcast mode — runs without ffmpeg; an upload just settles into its `FAILED` state.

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
npm --prefix server test       # server: vitest (API, stores, ws, studio)
npm run test:all               # both, one command
```

**1,138 Vitest tests pass:** 971 in the frontend and darkroom suite and 167 in the server suite. Four more server
tests run only against a live Supabase project and skip themselves without credentials. GitHub Actions runs lint,
typecheck and both suites on every push and pull request.

`e2e/*.js` are manual, macOS-bound headless-Chrome scripts (real WebRTC calls, real ffmpeg), not part of any
automated suite; each file's header comment has its run instructions.

## Docs

- [`docs/security-model.md`](docs/security-model.md) — threat model and fail-closed guarantees
- [`docs/drills/`](docs/drills) — live-call and podcast-take drill reports
- [`deploy/RUNBOOK.md`](deploy/RUNBOOK.md) — droplet deploy and operations

## License

[MIT](LICENSE) © 2026 Deanna Mason

Built during my M.S. in Software Development at Utah Tech University.
