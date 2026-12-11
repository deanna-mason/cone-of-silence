import { mkdtemp, stat, writeFile } from "node:fs/promises";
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
  it("reloads grants and events from disk", async () => {
    const path = await freshPath();
    const store = await FileTokenStore.open(path);
    const { token, grant } = await store.mint("alice");
    await store.relabel(grant.id, "alice-2");

    const reloaded = await FileTokenStore.open(path);
    const grants = await reloaded.list();
    expect(grants).toHaveLength(1);
    expect(grants[0]?.label).toBe("alice-2");
    expect((await reloaded.verify(token)).ok).toBe(true);
    expect((await reloaded.listEvents(grant.id)).map((e) => e.event)).toEqual([
      "minted",
      "relabeled",
    ]);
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
    expect(burned?.revokedAt).not.toBeNull();
    expect(burned?.lastUsedAt).not.toBeNull();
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
