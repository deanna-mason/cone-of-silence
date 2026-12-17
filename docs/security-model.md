# Security Model — Cone of Silence

This is an honest threat model. It separates three things and never blurs them:

- **Guarantees** — properties the design actually enforces in code.
- **Defense-in-depth** — layers that reduce blast radius but are not the primary
  control.
- **Accepted risks** — known limits we understand, have weighed, and chose to
  ship.

Every claim is grounded in the code paths named alongside it.

---

## 1. Architecture and trust model

Cone of Silence is a small-group (up to 4 seats) encrypted video app with a
podcast recording mode. Two parties hold infrastructure:

- **Vercel** serves the static frontend (Next.js).
- **A DigitalOcean droplet** runs the signaling WebSocket server and a coturn
  TURN relay (behind a TLS-terminating reverse proxy).

The droplet's only state is a JSON token file (`TOKEN_FILE`) of hashed access
tokens. There are no accounts and no database.

The server is a **trusted postman**. It relays signaling messages and issues
TURN credentials, but it **never sees plaintext media, the room secret, or any
key derived from it**. That is the load-bearing property this whole document
defends. The server *can* see metadata (§3) — the honesty of the model is in
naming exactly what "trusted postman" does and does not cover.

Media is peer-to-peer WebRTC in a full mesh; the TURN relay carries only
already-E2EE-encrypted frames when a direct path is unavailable, so a relayed
call is no more exposed to the server than a direct one.

---

## 2. The E2EE story

**Everything keys off one secret that the server never receives.**

### The room secret and its transport

A room is identified by two independent 128-bit random tokens minted
client-side (`lib/roomLink.ts`): a `roomId` and a `secret`, each 16 bytes
encoded as 22-char base64url. Both ride in the **URL fragment**
(`#r=<roomId>&s=<secret>`, `buildRoomHash`). The fragment is never sent in an
HTTP request and never appears in a WebSocket frame — the client stashes the
keys per-tab and sends only the `roomId` to the signaling server. The `secret`
is the E2EE root and the server has no path to it.

The capability URL *is* the access grant: whoever holds the full link
(`roomId` + `secret`) can derive the room's keys. This is a deliberate
capability-URL design (see §5 and §7).

### Key derivation (`lib/crypto/derive.ts`)

`decodeSecret` validates the secret against the exact 22-char base64url wire
format and rejects non-canonical encodings (the trailing 4 bits must be zero,
enforced by re-encode-and-compare) so the secret↔bytes mapping is a bijection.
The 16 bytes are imported as HKDF-SHA-256 input keying material, then
`deriveKey` produces **three independent, purpose-bound, non-extractable
WebCrypto keys** in one pass, using a fixed salt and distinct `info` labels:

- `mediaKey` — AES-GCM-256, for real-time media frames.
- `xferKey` — AES-GCM-256, for podcast episode transfer chunks.
- `proofKey` — HMAC-SHA-256, for the mutual join-proof.

All three are `extractable: false`; the raw keying material never leaves the
derivation function's stack. A leak of one derived key cannot be turned into the
others, and none can be exported back out through the WebCrypto API.

### Frame encryption (`lib/crypto/frameCipher.ts`, `lib/webrtc/e2ee.worker.ts`)

Each PeerLink runs its own Web Worker that transforms every encoded media frame
off the main thread. The AES-GCM nonce is a **96-bit IV = 32-bit random prefix +
64-bit big-endian counter** (`IvState`). The prefix is drawn fresh at every
`IvState` construction; the counter starts at 0, increments per frame, and
`next()` **throws rather than wrap** past 2^64-1 — nonce reuse under a fixed
prefix is a catastrophic GCM break, so the code refuses it structurally. Exactly
one `IvState` is constructed per encrypt pipe, at pipe attach time, and is never
shared or rebuilt with a stashed counter.

Encrypt and decrypt are **fail-closed in the right directions**: `encryptFrame`
throws loudly on bad input (a caller bug must never silently emit a
zero-plaintext frame), while `decryptFrame` returns `null` on *any* problem —
short input, bad/tampered tag, wrong key — and the worker transform **drops the
frame** (black tile) rather than throwing or ever forwarding plaintext. There is
no plaintext-fallback path in production.

Every sender is created through one funnel (`PeerLink.addLocalTrack`), which
attaches the encrypt transform before the track can send — camera, mic, and a
shared screen alike. Screen sharing adds up to two senders per link: the
screen's video and, when the sharer ticks the browser's "Share tab/system
audio" box, its audio. Both go through that funnel and every receiver gets the
decrypt transform in `ontrack`, so screen audio is encrypted exactly like the
mic.

Screen audio is "live-only" in the **digital** sense only: it rides the screen's
own stream, and the podcast tape records just the camera track plus its own
separate mic capture, so no screen-audio sample is ever written into a take.
That is not acoustic isolation. The tape mic runs with echo cancellation off
(`lib/podcast/recordGraph.ts`), so screen audio playing through **speakers**
— your own shared tab, or a peer's share — can bleed into the tape through the
air. The room shows a headphones note while a take is in progress and screen
audio is audible.

Two capture-side guards keep the call's own audio from being re-broadcast:
the Cone tab is excluded from the picker (`selfBrowserSurface: "exclude"`),
and a whole-screen or window capture's system audio is dropped before sending
unless the browser confirms `restrictOwnAudio` in the track's settings
(otherwise that mix would include every remote voice this tab plays). Tab-audio
captures are unaffected.

### Mutual join-proof gates all trust (`lib/webrtc/joinProof.ts`)

Before either side trusts a peer, **both** challenge each other with a random
16-byte nonce and must answer with `HMAC(proofKey, len(nonce) ‖ nonce ‖
len(responderPeerId) ‖ responderPeerId ‖ "resp")`. Two design details are the
actual defenses:

- **Responder-id binding** defeats reflection/replay: a bounced-back or replayed
  MAC was signed under the wrong identity and fails verification even though it
  is a genuine HMAC.
- **Length-prefixed MAC input** removes the concatenation ambiguity that would
  otherwise let an attacker who controls both its own peerId and the nonce
  choose a split point that reads back as a different, victim-accepted pair.

A peer proves nothing until it answers *our* outstanding challenge correctly.
The outstanding nonce is consumed on use (no replay), self-challenge is refused
in the constructor, and `proven`/`failed` are terminal. A **timeout is treated
as jank, not evidence** — the first expiry re-arms once with a fresh nonce while
the phase stays `pending` (all trust gates shut); only the second expiry fails.
Bad-MAC is immediately terminal at any point.

**Consequence — wrong-secret joiners are carded, honest incumbents are never
interrupted.** A joiner with the wrong secret derives the wrong `proofKey`,
never produces a valid MAC, and so is never proven by anyone — their media,
data, and roster presence stay gated (invisible/silent). The refusal card is
shown *only* to the wrong-secret joiner via a double-latch (`session.ts`), which
correctly withholds the card from an innocent incumbent across reconnect and
peer churn.

### E2EE guarantees vs. limits

- **Guarantee:** the server (and anyone who lacks the fragment secret) cannot
  read or forge media or episode content. Confidentiality and integrity of
  content hold against a server-MITM.
- **Guarantee:** a wrong-secret party cannot join the trusted set, be seen, or
  be heard.
- **Limit:** the secret is a *bearer capability*. Anyone who obtains the full
  URL is inside. See §3, §4, §5.

---

## 3. What the server CAN see (honest metadata list)

"Trusted postman" is confidentiality of *content*, not of *metadata*. The
signaling server and droplet operator can observe:

- **Room occupancy and membership churn** — which `roomId`s exist, how many
  seats are filled, and joins/leaves over time (the server routes signaling by
  `roomId`).
- **Connection timing** — when a room is created, when each participant joins
  and drops, call duration.
- **IP addresses** of every participant (signaling connection, and TURN-relayed
  traffic when TURN is used). Rate-limiting/lockout is IP-keyed. The IP the
  limiter sees is trustworthy: Caddy (no `trusted_proxies` configured)
  overwrites any client-supplied `X-Forwarded-For` with the true remote address.
- **Coarse traffic volume** for relayed streams passing through coturn.
- **No relay log**: coturn logging is off (`log-file=/dev/null` +
  `no-stdout-log` in `deploy/turnserver.conf`, since 2026-12-04), because its
  session lines pair both callers' IPs with join times. IPs and volume exist
  only in memory while relaying. Turn it on temporarily to debug (see RUNBOOK).
- **The token file**: each access token as a hash (never the token), its kind
  (host token, studio invite, studio pass), label, the UTC day it was made (no
  time of day), whether it is revoked, and whether a studio invite has been
  used. Verifying a token never writes: there is no record of when tokens are
  used and no event log (both removed 2026-12; the server strips them from an
  older file the first time it starts).
- Web hosts (Vercel, DigitalOcean) may also keep ordinary request logs.

The server does **not** see: the room `secret`, any derived key, media frames,
episode bytes, or the content of the encrypted data channel. There are no accounts. A server-MITM is
the exact adversary the E2EE exists to neutralize for *content*; it retains the
metadata above.

---

## 4. Client-persistent storage caveats (deliberate, documented)

The following live in `localStorage`, which is **device-persistent and
readable by any script running on the origin** (i.e. XSS-readable). This is a
deliberate architectural choice tied to the bearer model and a cross-origin API
on the droplet, not an oversight. It matches what `/privacy` tells users:

- **Host token** (`cos-create-token`, `lib/createToken.ts`) — deliberately
  durable so clearance outlives a single call; ended only by revocation or burn.
- **Studio pass** (`cos-studio-token`, `lib/studioPass.ts`) — the durable
  credential a guest gets by redeeming a single-use studio invite. Bearer, like
  the host token.
- **Pinned Studio room** (`cos-studio-room`, `lib/studioRoom.ts`) — the standing
  podcast room. It stores a full `RoomKeys`, **including the room `secret`**, so
  a room secret is device-persistent and XSS-exfiltratable here. Pinning now
  requires a studio pass. This is a conscious tradeoff: convenience, never
  authority — the secret still never reaches any server. It is the one place a
  room secret lives in the durable storage tier.
- **Take label** (`cos-take-label`, `lib/takeLabel.ts`), plus the studio name
  theme choice and most recent take ID. Low sensitivity. (The old
  last-convened timestamp is no longer kept; the studio surfaces delete
  `cos-studio-last-convened` if an older build left one.)

There is no session token and no cookie: accounts are gone, so `cos-session` no
longer exists. `sessionStorage` holds only tab-scoped state (the room keys of the
current call, device choice, and the admin secret on `/admin`). Podcast takes are
not in browser storage at all: they are files in a folder the user chooses
(`lib/podcast/vault.ts`); the browser remembers only the folder handle.

**The *live* per-call room secret is not in this tier.** During a call the room
keys are held in **`sessionStorage`** (`cos-room`, `lib/roomLink.ts`), which is
tab-scoped and cleared when the tab closes — a shorter-lived exposure than
`localStorage`. Only the deliberately pinned Studio room persists a secret past
the tab's life.

**Why this is acceptable, and the defense-in-depth that backs it.** There is
**no script-injection sink in the app**: a repo-wide search finds no
`dangerouslySetInnerHTML`, `innerHTML`, `eval`, or `new Function` in `app/`,
`components/`, `lib/`, or `hooks/`; React's default output escaping is the
standing control and there is no known XSS. The exposure is therefore "if an XSS
ever appears (a dependency, a future feature), the blast radius from
`localStorage` is total" — not "there is an XSS."

The defense-in-depth layer is a **live Content-Security-Policy**, set in
`next.config.ts` on every response, that contains an injected script's reach:

- `default-src 'self'`, `base-uri 'self'`, `object-src 'none'`,
  `frame-ancestors 'none'`, `form-action 'self'`, `upgrade-insecure-requests`.
- `connect-src 'self'` plus only the app's own API (`https`) and signaling
  (`wss`) origins — this is the exfiltration constraint: an injected script has
  nowhere off-origin to POST a stolen secret.
- `worker-src 'self' blob:` for the E2EE worker; `media-src 'self' blob:` for
  recorded-audio playback; `img-src 'self' data: blob:`; `font-src 'self'`.
- `script-src 'self' 'unsafe-inline'` and `style-src 'self' 'unsafe-inline'`.
  `'unsafe-inline'` is required and honestly disclosed: the App Router streams
  its payload via inline `<script>` tags and `next/font` injects inline
  `@font-face` styles. It is set statically in `next.config.ts` rather than via a
  per-request nonce, which would force every page to dynamic rendering.
  **There is no `'unsafe-eval'` in production** — no client WebAssembly, no
  `eval`, and the E2EE worker is a bundled ES module.

The response also carries HSTS (preload), `X-Content-Type-Options: nosniff`,
`Referrer-Policy: strict-origin-when-cross-origin`, `X-Frame-Options: DENY`, and
a `Permissions-Policy` that grants only `camera`/`microphone`/`autoplay`/
`fullscreen` to self and denies everything else.

The `localStorage`-vs-httpOnly-cookie tradeoff is defensible **precisely because
it is paired with this CSP**: `'unsafe-inline'` leaves script injection
conceivable, but `connect-src 'self'`-plus-own-API removes the injected script's
exfiltration path, turning a hypothetical XSS from clean takeover into a
contained event.

---

## 5. Known limits and accepted risks

Each item was verified against code during adversarial review.

### 5.1 — IV prefix as sole cross-pipe separation under a non-rotating key (accepted)

The GCM nonce's only cross-pipe separation is its **32-bit random prefix**, and
`mediaKey`/`xferKey` are HKDF'd with a *fixed* salt/info, so they are
**constant for the entire life of an invite link**, across every call and
participant — the key never rotates. Within a pipe there is no reuse (monotonic
counter, refuses to wrap). Across pipes, two sharing a prefix would collide from
counter 0 (two-time-pad + forgery on overlapping frames); the birthday bound is
≈50% at ~2^16 pipes.

- **No IV reuse across rebuilds** — a specifically checked worry, found
  **clean**: a fresh prefix is drawn per worker encrypt pipe, per
  `EpisodeSender.start()`, and every mesh rebuild constructs a fresh PeerLink →
  fresh worker → fresh `IvState`.
- **Negligible at project scale:** a podcast recorded a handful of times
  accumulates at most hundreds of pipes; collision probability ≈ (few hundred)²
  / 2^33 ≈ 10⁻⁵, and it is not exploitable by anyone who does not already hold
  the secret.
- **Future hardening:** widen the random IV portion, or fold a per-pipe random
  salt into the HKDF so each pipe gets an independent subkey (removes the
  shared-key birthday bound entirely). Not needed for this timeline.

### 5.2 — TURN credentials: 12h TTL, shared, handed to any joiner (accepted)

TURN creds use the standard coturn `use-auth-secret` REST model: `username =
floor(now/s) + ttl` (default 43200s = **12h**), `credential = HMAC-SHA1(secret,
username)`. Creds are **not per-user** — everyone joining in the same second gets
the same reusable credential, minted into every `created`/`joined` reply. Anyone
who can seat themselves in a room can harvest a credential and relay arbitrary
traffic through coturn for up to 12h.

- **Impact: bandwidth abuse only**, by a party already authorized into a room.
  Creds are never on an open endpoint.
- **Optional mitigation (config-only, no code change):** shorten the TURN TTL
  (1–2h still outlives any sane call while shrinking the reuse window).

### 5.3 — Unauthenticated join = seat-occupation DoS (accepted, inherent)

Only room *creation* is token-gated; *joining* requires only a `roomId`. Anyone
holding a `roomId` can occupy one of the 4 seats, so 4 squatters can make the
room appear full to a legitimate fifth participant. E2EE keeps a wrong-secret
squatter invisible and silent (§2), but they still consume a seat.

- This is **inherent to the capability-URL model**: the secret protects
  *confidentiality*, not seat *availability*, and reaching a room at all
  requires the unguessable 128-bit `roomId`. It reduces to "a party you already
  invited can grief." No fix; named as an accepted property.

### 5.4 — Signup username-enumeration oracle (retired)

Accounts and signup were removed, so this oracle no longer exists. The
analogous unauthenticated endpoints are rate-limited: `POST /tokens/verify` is
IP-locked-out after 5 failures per 60s (it does distinguish reasons such as
`invalid` vs `revoked`, but only for a token the caller already holds), and
`POST /tokens/redeem` answers every failure with the same 401 and the same
lockout.

### 5.5 — xfer envelope header AAD gap (accepted — confirmed safe to defer)

The episode-transfer chunk envelope carries `version ‖ enc ‖ reserved ‖ seq ‖
IV` in the clear; AES-GCM authenticates only the payload+tag, not these header
fields. Review traced every tamperable field and each collapses to a clean
fault:

- **IV** → any change fails the GCM tag → `decryptFrame` null → decrypt-failed
  fault. Not forgeable.
- **enc** → must be 1; `enc=0` is an unconditional plaintext-downgrade fault,
  checked before seq/count. No downgrade.
- **seq** → strictly `=== nextSeq`, bounded by announced count; reorder/replay
  faults.
- **version/length** → malformed-chunk fault.
- **JSON control frames** (name/size/sha256/codename) are cleartext, but chunk
  *content* is GCM-encrypted under `xferKey` (which a MITM lacks) and the final
  bytes are re-verified against the sidecar `sha256` at commit.

**Verdict:** a MITM gets **DoS + metadata visibility**, but **cannot forge or
silently corrupt episode content**. Both residuals a MITM already has by other
means (dropping the connection; the metadata the model already concedes).
Deferral is confirmed correct.

### 5.6 — Chrome-only podcast mode (accepted)

The E2EE worker relies on Chrome encoded-transform APIs (Insertable Streams /
RTCRtpScriptTransform). Podcast recording mode is supported on Chrome only; this
is a stated compatibility limit, not a security weakness.

---

## 6. ffmpeg untrusted-input protocol whitelist (historical)

Earlier versions let users upload recordings that the server processed with
ffmpeg, which was a read/SSRF primitive until `-protocol_whitelist file,pipe`
was added. **The upload and server-side ffmpeg feature has been removed**; the
server no longer accepts uploads or runs ffmpeg, so this finding no longer
applies. Kept for the record. (The darkroom's ffmpeg runs locally on the
operator's machine on the operator's own files.)

---

## 7. Account-tied rooms: considered and rejected (accounts are gone)

Accounts have since been removed entirely, which settles the question below.
Access is now host tokens and studio passes; a studio invite is **single-use**
(redeemed once, via `POST /tokens/redeem`, for a durable studio pass), so a
leaked invite link does not keep working. The reasoning is kept because it still
explains why the server never stores room keys.

A natural feature request was "let my account remember my room so a new device
just logs in and enters." We considered three ways to have the server help, and
rejected all three, because each weakens the trust root that §1–§2 depend on.

- **(A1) Server stores the room secret.** This is **key escrow**. It breaks the
  "server never sees the secret" guarantee outright. Rejected on principle.

- **(A3) Server stores only the `roomId`.** This adds a **new user↔room metadata
  association the server never held before**, for **zero UX gain**: a `roomId`
  without the `secret` cannot derive any key. Rejected as metadata-for-nothing.

- **(A2) Server stores a client-side-wrapped secret** under a password-derived
  wrap key. The only principled server option, but it needs a PAKE (e.g. OPAQUE)
  and re-wrap-on-password-change. Too large for this timeline; not adopted.

**Chosen approach: client-only "Studio Home."** The **capability URL itself is
the device-handoff mechanism**; the studio invite link carries the room keys in
its fragment (`#studio=<invite>&r=<roomId>&s=<secret>`), which the browser never
sends to a server. The pinned Studio room (§4) keeps its convenience state
**client-side only**. **The threat model in §1–§2 is unchanged.**

**Lost device.** There is no server copy to recover or revoke. Revoking the old
studio pass stops its holder opening (creating) new rooms, but anyone holding the old keys
could still join the old room, so the remedy is new keys: Set up a studio on
`/admin`, revoke the old passes and unused invites, mint fresh invites (see
`deploy/RUNBOOK.md`).

---

## 8. Areas attacked and found sound

Reported because "nothing exploitable here" is a result: join-proof
reflection/replay, `encryptFrame` fail-open (none — fail-closed both
directions), wrong-secret refusal-card logic, admin auth/lockout (constant-time compare,
per-IP lockout, operator secret required to be ≥16 chars at startup), token
handling (tokens hashed before lookup, single-use invite burned before a pass is
minted, fail-closed on store error), WebSocket Origin/upgrade (allowlisted Origin, 403 on foreign/missing,
128 KiB max payload), and room-create gating (token-required, fail-closed). No
bypass found in the E2EE core.
