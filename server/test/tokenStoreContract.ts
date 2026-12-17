import { describe, expect, it } from "vitest";
import type { TokenStore } from "../src/tokens/types.js";
import { GrantNotFoundError } from "../src/tokens/types.js";

/** Every TokenStore implementation must pass this exact suite.
 *
 * `prefix` is prepended to every label the suite mints so a store backed by a
 * shared database can scope its own cleanup to rows this suite owns. */
export function runTokenStoreContract(
  name: string,
  makeStore: () => Promise<TokenStore>,
  prefix = "",
) {
  describe(`TokenStore contract: ${name}`, () => {
    it("mints a grant and returns the plaintext token once", async () => {
      const store = await makeStore();
      const { token, grant } = await store.mint(`${prefix}alice`);
      expect(token).toMatch(/^[A-Za-z0-9_-]{22}$/);
      expect(grant.label).toBe(`${prefix}alice`);
      expect(grant.revoked).toBe(false);
      expect(grant.used).toBe(false);
      expect(grant.createdOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(Object.keys(grant).sort()).toEqual(["createdOn", "id", "kind", "label", "revoked", "used"]);
      const listed = await store.list();
      expect(listed.map((g) => g.id)).toContain(grant.id);
      // plaintext token must not appear anywhere in the listing
      expect(JSON.stringify(listed)).not.toContain(token);
    });

    it("verifies a minted token without changing the grant", async () => {
      const store = await makeStore();
      const { token, grant } = await store.mint(`${prefix}bob`);
      const result = await store.verify(token);
      expect(result.ok).toBe(true);
      if (result.ok) expect(result.grant).toEqual(grant);
      const after = (await store.list()).find((g) => g.id === grant.id);
      expect(after).toEqual(grant);
    });

    it("rejects an unknown token as invalid", async () => {
      const store = await makeStore();
      await store.mint(`${prefix}dave`);
      const result = await store.verify("AAAAAAAAAAAAAAAAAAAAAA");
      expect(result).toEqual({ ok: false, reason: "invalid" });
    });

    it("relabels a grant", async () => {
      const store = await makeStore();
      const { grant } = await store.mint(`${prefix}frank`);
      const updated = await store.relabel(grant.id, `${prefix}frank-laptop`);
      expect(updated).toEqual({ ...grant, label: `${prefix}frank-laptop` });
    });

    it("revoked tokens fail verify with reason revoked; restore reactivates", async () => {
      const store = await makeStore();
      const { token, grant } = await store.mint(`${prefix}grace`);
      await store.revoke(grant.id);
      expect(await store.verify(token)).toEqual({ ok: false, reason: "revoked" });
      const revoked = (await store.list()).find((g) => g.id === grant.id);
      expect(revoked).toMatchObject({ revoked: true, used: false });
      const restored = await store.restore(grant.id);
      expect(restored).toEqual(grant);
      const again = await store.verify(token);
      expect(again.ok).toBe(true);
    });

    it("purge removes the grant", async () => {
      const store = await makeStore();
      const { token, grant } = await store.mint(`${prefix}heidi`);
      await store.purge(grant.id);
      expect((await store.list()).map((g) => g.id)).not.toContain(grant.id);
      expect(await store.verify(token)).toEqual({ ok: false, reason: "invalid" });
    });

    it("relabel/revoke/restore/purge on unknown id throw GrantNotFoundError", async () => {
      const store = await makeStore();
      await expect(store.relabel("nope", "x")).rejects.toBeInstanceOf(GrantNotFoundError);
      await expect(store.revoke("nope")).rejects.toBeInstanceOf(GrantNotFoundError);
      await expect(store.restore("nope")).rejects.toBeInstanceOf(GrantNotFoundError);
      await expect(store.purge("nope")).rejects.toBeInstanceOf(GrantNotFoundError);
    });

    it("mints room-creation by default and carries kind on the grant", async () => {
      const store = await makeStore();
      const { grant } = await store.mint(`${prefix}default-kind`);
      expect(grant.kind).toBe("room-creation");
    });

    it("verify rejects a kind mismatch as invalid", async () => {
      const store = await makeStore();
      const { token } = await store.mint(`${prefix}invite-tok`, "studio-invite");
      expect(await store.verify(token)).toEqual({ ok: false, reason: "invalid" });
      const ok = await store.verify(token, { kind: "studio-invite" });
      expect(ok.ok).toBe(true);
    });

    it("redeem burns a studio-invite token exactly once", async () => {
      const store = await makeStore();
      const { token, grant } = await store.mint(`${prefix}one-shot`, "studio-invite");
      const first = await store.redeem(token);
      expect(first.ok).toBe(true);
      if (first.ok) expect(first.grant).toMatchObject({ revoked: true, used: true });
      const second = await store.redeem(token);
      expect(second).toEqual({ ok: false, reason: "revoked" });
      const burned = (await store.list()).find((g) => g.id === grant.id);
      expect(burned).toMatchObject({ revoked: true, used: true });
    });

    it("restore un-burns a redeemed invite so it can be redeemed again", async () => {
      const store = await makeStore();
      const { token, grant } = await store.mint(`${prefix}round-trip`, "studio-invite");
      expect((await store.redeem(token)).ok).toBe(true);
      const restored = await store.restore(grant.id);
      expect(restored).toEqual(grant);
      expect(restored).toMatchObject({ revoked: false, used: false });
      const again = await store.redeem(token);
      expect(again.ok).toBe(true);
    });

    it("revoking an unused invite does not mark it used", async () => {
      const store = await makeStore();
      const { grant } = await store.mint(`${prefix}never-used`, "studio-invite");
      const revoked = await store.revoke(grant.id);
      expect(revoked).toMatchObject({ revoked: true, used: false });
    });

    it("redeem refuses room-creation tokens", async () => {
      const store = await makeStore();
      const { token } = await store.mint(`${prefix}not-invite`);
      expect(await store.redeem(token)).toEqual({ ok: false, reason: "invalid" });
    });
  });
}
