import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/http/app.js";
import { FileTokenStore } from "../src/tokens/fileStore.js";

describe("app surface", () => {
  it("auth and studio routes are gone", async () => {
    const dir = await mkdtemp(join(tmpdir(), "cos-app-"));
    const store = await FileTokenStore.open(join(dir, "tokens.json"));
    const app = createApp({ store, adminSecret: "s".repeat(32), allowedOrigins: [] });
    expect((await request(app).post("/auth/login").send({})).status).toBe(404);
    expect((await request(app).get("/studio/recordings")).status).toBe(404);
  });
});
