import { mkdtemp, readFile, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { FileTokenStore } from "../src/tokens/fileStore.js";
import { StoreUnavailableError } from "../src/tokens/types.js";
import { runTokenStoreContract } from "./tokenStoreContract.js";

async function freshPath(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "cos-tokens-"));
  return join(dir, "tokens.json");
}

runTokenStoreContract("FileTokenStore", async () =>
  FileTokenStore.open(await freshPath()),
);

describe("FileTokenStore persistence", () => {
  it("reloads grants from disk", async () => {
    const path = await freshPath();
    const store = await FileTokenStore.open(path);
    const { token, grant } = await store.mint("alice");
    await store.relabel(grant.id, "alice-2");

    const reloaded = await FileTokenStore.open(path);
    const grants = await reloaded.list();
    expect(grants).toHaveLength(1);
    expect(grants[0]?.label).toBe("alice-2");
    expect((await reloaded.verify(token)).ok).toBe(true);
    expect(grants[0]).toEqual({ ...grant, label: "alice-2" });
  });

  it("verify never writes to disk", async () => {
    const path = await freshPath();
    const store = await FileTokenStore.open(path);
    const { token } = await store.mint("alice", "studio");
    const before = await readFile(path, "utf8");
    const mtimeBefore = (await stat(path)).mtimeMs;
    await new Promise((r) => setTimeout(r, 20));
    expect((await store.verify(token, { kind: "studio" })).ok).toBe(true);
    expect((await store.verify(token)).ok).toBe(false); // wrong kind
    expect((await store.verify("AAAAAAAAAAAAAAAAAAAAAA")).ok).toBe(false);
    expect(await readFile(path, "utf8")).toBe(before);
    expect((await stat(path)).mtimeMs).toBe(mtimeBefore);
  });

  it("writes only grants with day-only dates and no timing fields", async () => {
    const path = await freshPath();
    const store = await FileTokenStore.open(path);
    const { token } = await store.mint("inv", "studio-invite");
    await store.redeem(token);
    const onDisk = JSON.parse(await readFile(path, "utf8"));
    expect(Object.keys(onDisk)).toEqual(["grants"]);
    expect(Object.keys(onDisk.grants[0]).sort()).toEqual(
      ["createdOn", "id", "kind", "label", "revoked", "tokenHash", "used"],
    );
    expect(onDisk.grants[0].createdOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(onDisk.grants[0]).toMatchObject({ revoked: true, used: true });
  });
});

describe("FileTokenStore corruption handling", () => {
  it("rejects with StoreUnavailableError when the file contains invalid JSON", async () => {
    const path = await freshPath();
    await writeFile(path, "{ not json");

    await expect(FileTokenStore.open(path)).rejects.toBeInstanceOf(
      StoreUnavailableError,
    );
  });

  it("rejects with StoreUnavailableError when the file is valid JSON of the wrong shape", async () => {
    const path = await freshPath();
    await writeFile(path, "{}");

    await expect(FileTokenStore.open(path)).rejects.toBeInstanceOf(
      StoreUnavailableError,
    );
  });

  it("starts a working empty store when the file is merely missing", async () => {
    const path = await freshPath();

    const store = await FileTokenStore.open(path);
    const { grant } = await store.mint("bob");

    expect((await store.list()).map((g) => g.id)).toEqual([grant.id]);
  });
});

describe("FileTokenStore legacy grant normalization", () => {
  it("normalizes legacy grants without kind field to room-creation", async () => {
    const path = await freshPath();
    const legacyGrant = {
      id: "test-grant-id",
      label: "legacy-token",
      tokenHash: "abc123hash",
      createdAt: "2026-01-01T00:00:00Z",
      lastUsedAt: null,
      revokedAt: null,
      // Note: no 'kind' field (legacy shape)
    };
    await writeFile(
      path,
      JSON.stringify({
        grants: [legacyGrant],
        events: [],
      }),
    );

    const store = await FileTokenStore.open(path);
    const grants = await store.list();

    expect(grants).toHaveLength(1);
    expect(grants[0]?.id).toBe("test-grant-id");
    expect(grants[0]?.kind).toBe("room-creation");
  });
});

describe("FileTokenStore token kinds", () => {
  it("verify accepts any kind in an array", async () => {
    const store = await FileTokenStore.open(await freshPath());
    const studio = await store.mint("pass", "studio");
    const invite = await store.mint("inv", "studio-invite");
    const kind = ["room-creation", "studio"] as const;
    expect((await store.verify(studio.token, { kind })).ok).toBe(true);
    expect(await store.verify(invite.token, { kind })).toEqual({ ok: false, reason: "invalid" });
  });

  it("redeem burns a studio-invite once", async () => {
    const store = await FileTokenStore.open(await freshPath());
    const { token, grant } = await store.mint("inv", "studio-invite");
    expect((await store.redeem(token)).ok).toBe(true);
    const burned = (await store.list()).find((g) => g.id === grant.id);
    expect(burned).toMatchObject({ revoked: true, used: true });
    expect(await store.redeem(token)).toEqual({ ok: false, reason: "revoked" });
  });

  it("redeem refuses other kinds", async () => {
    const store = await FileTokenStore.open(await freshPath());
    const host = await store.mint("h", "room-creation");
    const studio = await store.mint("s", "studio");
    expect(await store.redeem(host.token)).toEqual({ ok: false, reason: "invalid" });
    expect(await store.redeem(studio.token)).toEqual({ ok: false, reason: "invalid" });
  });

  it("open() maps legacy signup rows to studio-invite", async () => {
    const path = await freshPath();
    await writeFile(
      path,
      JSON.stringify({
        grants: [
          { id: "1", label: "old", kind: "signup", tokenHash: "x", createdAt: "2026-01-01T00:00:00.000Z", lastUsedAt: null, revokedAt: null },
        ],
        events: [],
      }),
    );
    const store = await FileTokenStore.open(path);
    expect((await store.list())[0]?.kind).toBe("studio-invite");
  });
});

describe("FileTokenStore file mode", () => {
  it.skipIf(process.platform === "win32")("writes the token file mode 600", async () => {
    const path = await freshPath();
    const store = await FileTokenStore.open(path);
    await store.mint("alice");
    expect((await stat(path)).mode & 0o777).toBe(0o600);
    await store.mint("bob"); // rewrite via tmp+rename keeps it 600
    expect((await stat(path)).mode & 0o777).toBe(0o600);
  });
});

// Mirrors the real pre-change live file: four grants plus an event log.
const LEGACY_LIVE = {
  grants: [
    {
      id: "2f78acff-0000", label: "this browser · 2026-12-04", kind: "studio", tokenHash: "h1",
      createdAt: "2026-12-04T15:55:01.000Z", lastUsedAt: "2026-12-17T03:23:09.000Z", revokedAt: null,
    },
    {
      id: "eeb5767d-0000", label: "nightrunner", kind: "studio-invite", tokenHash: "h2",
      createdAt: "2026-12-04T15:56:12.000Z", lastUsedAt: "2026-12-05T05:46:30.000Z", revokedAt: "2026-12-05T05:46:30.000Z",
    },
    {
      id: "83737f44-0000", label: "bravoniner", kind: "room-creation", tokenHash: "h3",
      createdAt: "2026-12-04T15:57:00.000Z", lastUsedAt: null, revokedAt: null,
    },
    {
      id: "e8080e48-0000", label: "nightrunner", kind: "studio", tokenHash: "h4",
      createdAt: "2026-12-05T05:46:30.500Z", lastUsedAt: "2026-12-16T22:10:00.000Z", revokedAt: null,
    },
  ],
  events: [
    { id: "ev1", tokenId: "2f78acff-0000", event: "minted", occurredAt: "2026-12-04T15:55:01.000Z", detail: null },
    { id: "ev2", tokenId: "eeb5767d-0000", event: "redeemed", occurredAt: "2026-12-05T05:46:30.000Z", detail: null },
  ],
};

describe("FileTokenStore legacy migration", () => {
  it("migrates the legacy live file in place, wiping timing data from disk on open", async () => {
    const path = await freshPath();
    await writeFile(path, JSON.stringify(LEGACY_LIVE, null, 2));

    const store = await FileTokenStore.open(path);

    const expected = [
      { id: "2f78acff-0000", label: "this browser · 2026-12-04", kind: "studio", createdOn: "2026-12-04", revoked: false, used: false },
      { id: "eeb5767d-0000", label: "nightrunner", kind: "studio-invite", createdOn: "2026-12-04", revoked: true, used: true },
      { id: "83737f44-0000", label: "bravoniner", kind: "room-creation", createdOn: "2026-12-04", revoked: false, used: false },
      { id: "e8080e48-0000", label: "nightrunner", kind: "studio", createdOn: "2026-12-05", revoked: false, used: false },
    ];
    expect(await store.list()).toEqual(expected);

    // Rewritten on disk during open(), before any mutation.
    const raw = await readFile(path, "utf8");
    const onDisk = JSON.parse(raw);
    expect(onDisk).toEqual({
      grants: expected.map((g, i) => ({ ...g, tokenHash: `h${i + 1}` })),
    });
    for (const gone of ["events", "occurredAt", "lastUsedAt", "revokedAt", "createdAt", "T15:5", "T05:46"]) {
      expect(raw).not.toContain(gone);
    }
    if (process.platform !== "win32") expect((await stat(path)).mode & 0o777).toBe(0o600);
  });

  it("an admin-revoked (never redeemed) legacy invite migrates as revoked, not used", async () => {
    const path = await freshPath();
    await writeFile(path, JSON.stringify({
      grants: [{
        id: "x", label: "spare", kind: "studio-invite", tokenHash: "h",
        createdAt: "2026-12-01T10:00:00.000Z", lastUsedAt: null, revokedAt: "2026-12-02T10:00:00.000Z",
      }],
      events: [],
    }));
    const [g] = await (await FileTokenStore.open(path)).list();
    expect(g).toMatchObject({ revoked: true, used: false, createdOn: "2026-12-01" });
  });

  it("migrated legacy tokens still verify, and a burned invite stays burned", async () => {
    const path = await freshPath();
    const seed = await FileTokenStore.open(path);
    const pass = await seed.mint("p", "studio");
    const invite = await seed.mint("i", "studio-invite");
    await seed.redeem(invite.token);
    // Re-express the file in the legacy shape, as the old server would have written it.
    const current = JSON.parse(await readFile(path, "utf8"));
    const legacy = {
      grants: current.grants.map((g: Record<string, unknown>) => ({
        id: g.id, label: g.label, kind: g.kind, tokenHash: g.tokenHash,
        createdAt: `${g.createdOn}T12:00:00.000Z`,
        lastUsedAt: g.used ? "2026-12-05T05:46:30.000Z" : null,
        revokedAt: g.revoked ? "2026-12-05T05:46:30.000Z" : null,
      })),
      events: [],
    };
    await writeFile(path, JSON.stringify(legacy));

    const store = await FileTokenStore.open(path);
    expect((await store.verify(pass.token, { kind: "studio" })).ok).toBe(true);
    expect(await store.redeem(invite.token)).toEqual({ ok: false, reason: "revoked" });
  });

  it("loads a file already in the new shape unchanged and does not rewrite it", async () => {
    const path = await freshPath();
    const seed = await FileTokenStore.open(path);
    await seed.mint("a", "studio");
    const { token } = await seed.mint("b", "studio-invite");
    await seed.redeem(token);
    const before = await readFile(path, "utf8");
    const mtimeBefore = (await stat(path)).mtimeMs;
    await new Promise((r) => setTimeout(r, 20));

    const store = await FileTokenStore.open(path);

    expect(await store.list()).toEqual(await seed.list());
    expect(await readFile(path, "utf8")).toBe(before);
    expect((await stat(path)).mtimeMs).toBe(mtimeBefore);
  });

  it("rejects a row it cannot interpret with StoreUnavailableError", async () => {
    const path = await freshPath();
    await writeFile(path, JSON.stringify({ grants: [{ id: "x", label: "y", tokenHash: "z" }] }));
    await expect(FileTokenStore.open(path)).rejects.toBeInstanceOf(StoreUnavailableError);
  });
});
