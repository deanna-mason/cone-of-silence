import { createServer } from "node:http";
import { createApp } from "./http/app.js";
import { FileTokenStore } from "./tokens/fileStore.js";
import { iceServers, turnConfigFromEnv } from "./turn/creds.js";
import { attachSignaling } from "./ws/attach.js";

const adminSecret = process.env.ADMIN_SECRET ?? "";
if (adminSecret.length < 16) {
  console.error("ADMIN_SECRET env var required (16+ chars). Refusing to start.");
  process.exit(1);
}

const allowedOrigins = (process.env.ALLOWED_ORIGINS ?? "http://localhost:3000")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

let turnCfg;
try {
  turnCfg = turnConfigFromEnv(process.env);
} catch (err) {
  console.error("TURN misconfigured:", (err as Error).message, "— refusing to start.");
  process.exit(1);
}
console.log(
  turnCfg ? `TURN relay configured: ${turnCfg.urls.join(", ")}` : "TURN not configured — STUN only",
);

const port = Number(process.env.PORT ?? 8787);
const store = await FileTokenStore.open(process.env.TOKEN_FILE ?? "data/tokens.json");
const app = createApp({ store, adminSecret, allowedOrigins });
const httpServer = createServer(app);
attachSignaling(httpServer, {
  store,
  allowedOrigins,
  iceServers: () => iceServers(turnCfg, Date.now()),
});
// HOST=127.0.0.1 in production keeps the port reachable only through Caddy; unset listens on all interfaces.
const host = process.env.HOST || undefined;
httpServer.listen(port, host, () => {
  console.log(`cone-of-silence server (http + ws) listening on ${host ?? ""}:${port}`);
});
