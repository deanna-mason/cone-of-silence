# Cone of Silence — server

One Node process: Express HTTP API plus the WebSocket signaling endpoint
(`/ws`, protocol in `../lib/webrtc/protocol.ts`). Rooms live in memory. The
only state on disk is a JSON file of hashed access tokens (`TOKEN_FILE`).

## API

| Route | Meaning |
| --- | --- |
| `POST /tokens/verify` | check a `room-creation` or `studio` token |
| `POST /tokens/redeem` | swap a single-use `studio-invite` for a `studio` pass |
| `GET/POST/PATCH/DELETE /admin/tokens[/:id]` | mint, list, relabel, revoke, purge (bearer `ADMIN_SECRET`) |
| `WS /ws` | call signaling |

## Dev

    cd server && cp env.example .env && npm i && npm run dev   # :8787
    npm run dev                                                # repo root, :3000

Mint a host token on `/admin`, then open the lobby with `#create=<token>`.

## Environment (`server/.env`)

| Var | Meaning |
| --- | --- |
| `ADMIN_SECRET` | 16+ chars; required |
| `TOKEN_FILE` | token store path (default `data/tokens.json`) |
| `ALLOWED_ORIGINS` | comma-separated CORS and ws origins (default `http://localhost:3000`) |
| `PORT`, `HOST` | default 8787, all interfaces |
| `TURN_SECRET`, `TURN_URLS`, `TURN_TTL_SECONDS` | optional TURN; secret and URLs together, TTL default 12h |

Frontend env is in the root `env.example`.

## Tests

    npm test
    npm run typecheck
