import { describe, expect, it } from "vitest";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import request from "supertest";
import { createApp } from "../src/http/app.js";
import { FileTokenStore } from "../src/tokens/fileStore.js";
import { StoreUnavailableError, type TokenStore } from "../src/tokens/types.js";
import { FakeAccountStore, FakeRecordingStore } from "./fakes.js";

async function setup() {
  const dir = await mkdtemp(join(tmpdir(), "cos-verify-"));
  const store = await FileTokenStore.open(join(dir, "tokens.json"));
  const uploadDir = await mkdtemp(join(tmpdir(), "cos-verify-uploads-"));
  const app = createApp({
    store,
    accounts: new FakeAccountStore(),
    adminSecret: "s".repeat(32),
    allowedOrigins: [],
    recordings: new FakeRecordingStore(),
    uploadDir,
    runner: { kick() {} },
  });
  return { app, store };
}

describe("POST /tokens/verify", () => {
  it("confirms a valid token WITHOUT touching lastUsedAt, and returns its label", async () => {
    const { app, store } = await setup();
    const { token, grant } = await store.mint("alice");
    const res = await request(app).post("/tokens/verify").send({ token });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ valid: true, label: "alice" });
    const after = (await store.list()).find((g) => g.id === grant.id);
    expect(after?.lastUsedAt).toBeNull(); // lobby check ≠ room creation
  });

  it("verifies a studio pass only when kind:\"studio\"", async () => {
    const { app, store } = await setup();
    const { token } = await store.mint("pass", "studio");
    const plain = await request(app).post("/tokens/verify").send({ token });
    expect(plain.body).toEqual({ valid: false, reason: "invalid" });
    const studio = await request(app).post("/tokens/verify").send({ token, kind: "studio" });
    expect(studio.body).toEqual({ valid: true, label: "pass" });
  });

  it("an unknown kind is invalid and counts as a lockout failure", async () => {
    const { app, store } = await setup();
    const { token } = await store.mint("x");
    const res = await request(app).post("/tokens/verify").send({ token, kind: "studio-invite" });
    expect(res.body).toEqual({ valid: false, reason: "invalid" });
    for (let i = 0; i < 4; i++) await request(app).post("/tokens/verify").send({ token, kind: "bogus" });
    const locked = await request(app).post("/tokens/verify").send({ token });
    expect(locked.status).toBe(429);
  });

  it("reports revoked tokens", async () => {
    const { app, store } = await setup();
    const { token, grant } = await store.mint("bob");
    await store.revoke(grant.id);
    const res = await request(app).post("/tokens/verify").send({ token });
    expect(res.body).toEqual({ valid: false, reason: "revoked" });
  });

  it("rejects malformed tokens without consulting the store", async () => {
    const { app } = await setup();
    const res = await request(app).post("/tokens/verify").send({ token: "short" });
    expect(res.body).toEqual({ valid: false, reason: "invalid" });
  });

  it("requires no Authorization header (it is the lobby's endpoint)", async () => {
    const { app, store } = await setup();
    const { token } = await store.mint("carol");
    const res = await request(app).post("/tokens/verify").send({ token });
    expect(res.status).toBe(200);
  });

  it("rejects non-string and missing tokens without consulting the store", async () => {
    const { app } = await setup();
    const numeric = await request(app).post("/tokens/verify").send({ token: 123 });
    expect(numeric.body).toEqual({ valid: false, reason: "invalid" });
    const missing = await request(app).post("/tokens/verify").send({});
    expect(missing.body).toEqual({ valid: false, reason: "invalid" });
  });

  it("locks out repeated failed probes from one IP after 5 tries, mirroring login's lockout", async () => {
    // Unauthenticated credential oracle: without a limiter, the 22-char token
    // space can be hammered from one IP at line rate. Same thresholds and 429
    // body as /auth/login.
    const { app } = await setup();
    const bogus = "a".repeat(22);
    for (let i = 0; i < 5; i++) {
      const res = await request(app).post("/tokens/verify").send({ token: bogus });
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ valid: false, reason: "invalid" });
    }
    const locked = await request(app).post("/tokens/verify").send({ token: bogus });
    expect(locked.status).toBe(429);
    expect(locked.body).toEqual({ error: "too many attempts" });
  });

  it("a successful verify clears the failure count", async () => {
    const { app, store } = await setup();
    const { token } = await store.mint("dave");
    const bogus = "a".repeat(22);
    for (let i = 0; i < 4; i++) {
      await request(app).post("/tokens/verify").send({ token: bogus });
    }
    const good = await request(app).post("/tokens/verify").send({ token });
    expect(good.status).toBe(200);
    // Counter reset: four more failures still sit below the threshold.
    for (let i = 0; i < 4; i++) {
      const res = await request(app).post("/tokens/verify").send({ token: bogus });
      expect(res.status).toBe(200);
    }
  });

  it("store outage → 503 channel unavailable (fail closed)", async () => {
    const broken: TokenStore = {
      verify: async () => { throw new StoreUnavailableError("db down"); },
      mint: async () => { throw new StoreUnavailableError("db down"); },
      redeem: async () => { throw new StoreUnavailableError("db down"); },
      list: async () => { throw new StoreUnavailableError("db down"); },
      listEvents: async () => { throw new StoreUnavailableError("db down"); },
      relabel: async () => { throw new StoreUnavailableError("db down"); },
      revoke: async () => { throw new StoreUnavailableError("db down"); },
      restore: async () => { throw new StoreUnavailableError("db down"); },
      purge: async () => { throw new StoreUnavailableError("db down"); },
    };
    const brokenUploadDir = await mkdtemp(join(tmpdir(), "cos-verify-broken-uploads-"));
    const app = createApp({
      store: broken,
      accounts: new FakeAccountStore(),
      adminSecret: "s".repeat(32),
      allowedOrigins: [],
      recordings: new FakeRecordingStore(),
      uploadDir: brokenUploadDir,
      runner: { kick() {} },
    });
    const res = await request(app).post("/tokens/verify").send({ token: "a".repeat(22) });
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: "channel unavailable" });
  });

  describe("POST /tokens/redeem", () => {
    const TOKEN_RE = /^[A-Za-z0-9_-]{22}$/;

    it("redeem swaps an invite for a pass", async () => {
      const { app, store } = await setup();
      const { token: invite } = await store.mint("guest", "studio-invite");
      const res = await request(app).post("/tokens/redeem").send({ token: invite });
      expect(res.status).toBe(201);
      expect(res.body.label).toBe("guest");
      expect(res.body.token).toMatch(TOKEN_RE);
      expect(res.body.token).not.toBe(invite);
      expect((await store.verify(res.body.token, { kind: "studio" })).ok).toBe(true);
    });

    it("second redeem -> 401", async () => {
      const { app, store } = await setup();
      const { token } = await store.mint("guest", "studio-invite");
      await request(app).post("/tokens/redeem").send({ token });
      const again = await request(app).post("/tokens/redeem").send({ token });
      expect(again.status).toBe(401);
      expect(again.body).toEqual({ error: "denied" });
    });

    it("redeem of a room-creation token -> 401", async () => {
      const { app, store } = await setup();
      const { token } = await store.mint("host");
      const res = await request(app).post("/tokens/redeem").send({ token });
      expect(res.status).toBe(401);
      expect(res.body).toEqual({ error: "denied" });
    });

    it("rejects extra body fields", async () => {
      const { app, store } = await setup();
      const { token } = await store.mint("guest", "studio-invite");
      const res = await request(app).post("/tokens/redeem").send({ token, kind: "studio" });
      expect(res.status).toBe(401);
    });

    it("six bad redeems from one IP -> 429", async () => {
      const { app } = await setup();
      for (let i = 0; i < 5; i++) {
        const res = await request(app).post("/tokens/redeem").send({ token: "a".repeat(22) });
        expect(res.status).toBe(401);
      }
      const locked = await request(app).post("/tokens/redeem").send({ token: "a".repeat(22) });
      expect(locked.status).toBe(429);
      expect(locked.body).toEqual({ error: "too many attempts" });
    });

    it("mint failure after the burn -> 503 and the invite is restored for retry", async () => {
      const { app, store } = await setup();
      const { token: invite } = await store.mint("guest", "studio-invite");
      let failMint = true;
      const flaky = Object.create(store) as TokenStore;
      flaky.mint = async (label, kind) => {
        if (failMint) throw new StoreUnavailableError("db down");
        return store.mint(label, kind);
      };
      const flakyApp = createApp({
        store: flaky,
        accounts: new FakeAccountStore(),
        adminSecret: "s".repeat(32),
        allowedOrigins: [],
        recordings: new FakeRecordingStore(),
        uploadDir: await mkdtemp(join(tmpdir(), "cos-redeem-flaky-")),
        runner: { kick() {} },
      });
      const failed = await request(flakyApp).post("/tokens/redeem").send({ token: invite });
      expect(failed.status).toBe(503);
      expect(failed.body).toEqual({ error: "channel unavailable" });
      failMint = false;
      const retry = await request(flakyApp).post("/tokens/redeem").send({ token: invite });
      expect(retry.status).toBe(201);
      expect(retry.body.label).toBe("guest");
    });

    it("store outage -> 503 and does not count toward lockout", async () => {
      const down = () => { throw new StoreUnavailableError("db down"); };
      const broken = { redeem: async () => down(), verify: async () => down() } as unknown as TokenStore;
      const app = createApp({
        store: broken,
        accounts: new FakeAccountStore(),
        adminSecret: "s".repeat(32),
        allowedOrigins: [],
        recordings: new FakeRecordingStore(),
        uploadDir: await mkdtemp(join(tmpdir(), "cos-redeem-uploads-")),
        runner: { kick() {} },
      });
      for (let i = 0; i < 7; i++) {
        const res = await request(app).post("/tokens/redeem").send({ token: "a".repeat(22) });
        expect(res.status).toBe(503);
        expect(res.body).toEqual({ error: "channel unavailable" });
      }
    });
  });
});
