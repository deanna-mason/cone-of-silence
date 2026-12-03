import { Router, type Request, type Response } from "express";
import type { TokenKind, TokenStore } from "../tokens/types.js";
import { Lockout } from "./lockout.js";

const TOKEN_RE = /^[A-Za-z0-9_-]{22}$/;
const MAX_FAILURES = 5;
const LOCKOUT_MS = 60_000;

export function createVerifyRouter(store: TokenStore): Router {
  const router = Router();
  // IP-keyed lockout with /auth/login's thresholds and 429 body: this route is
  // unauthenticated by design, so without it the 22-char token space can be
  // hammered from one address at line rate.
  const failures = new Lockout(MAX_FAILURES, LOCKOUT_MS);
  const redeemFailures = new Lockout(MAX_FAILURES, LOCKOUT_MS);

  // Unauthenticated by design: it only answers "is this token live?"
  // Token arrives in the BODY — never a URL, never server logs.
  router.post("/tokens/verify", async (req: Request, res: Response) => {
    const key = req.ip ?? "unknown";
    if (failures.isLocked(key)) {
      res.status(429).json({ error: "too many attempts" });
      return;
    }
    const body = (req.body as Record<string, unknown> | undefined) ?? {};
    const token = body.token;
    // kind is optional; only these two are verifiable here. An invite is never
    // a credential, so "studio-invite" (like any unknown value) is a failure.
    const rawKind = body.kind;
    const kind: TokenKind | null =
      rawKind === undefined ? "room-creation" : rawKind === "room-creation" || rawKind === "studio" ? rawKind : null;
    if (typeof token !== "string" || !TOKEN_RE.test(token) || kind === null) {
      // Deliberately stricter than authRoutes, which 400s shape-invalid input
      // before its lockout check: this is an unauthenticated oracle, so
      // shape-invalid tokens count toward lockout too. Don't "fix" this for
      // consistency with authRoutes.
      failures.recordFailure(key);
      res.json({ valid: false, reason: "invalid" });
      return;
    }
    try {
      const result = await store.verify(token, { touch: false, kind });
      if (result.ok) {
        failures.clear(key);
        res.json({ valid: true, label: result.grant.label });
      } else {
        failures.recordFailure(key);
        res.json({ valid: false, reason: result.reason });
      }
    } catch {
      // A store outage isn't a credential failure — don't let it count toward
      // (or leak through) the lockout.
      res.status(503).json({ error: "channel unavailable" }); // fail closed
    }
  });

  // Swaps a single-use studio-invite for a durable studio pass. Body is
  // exactly { token }; every failure is an indistinguishable 401.
  router.post("/tokens/redeem", async (req: Request, res: Response) => {
    const key = req.ip ?? "unknown";
    if (redeemFailures.isLocked(key)) {
      res.status(429).json({ error: "too many attempts" });
      return;
    }
    const body = req.body as Record<string, unknown> | undefined;
    const token = body?.token;
    const exact = body !== null && typeof body === "object" && Object.keys(body).length === 1;
    if (!exact || typeof token !== "string" || !TOKEN_RE.test(token)) {
      redeemFailures.recordFailure(key);
      res.status(401).json({ error: "denied" });
      return;
    }
    let burned;
    try {
      burned = await store.redeem(token);
    } catch {
      res.status(503).json({ error: "channel unavailable" }); // fail closed, not a credential failure
      return;
    }
    if (!burned.ok) {
      redeemFailures.recordFailure(key);
      res.status(401).json({ error: "denied" });
      return;
    }
    try {
      // Burn first, then mint: minting first would let two concurrent redeems
      // each get a pass.
      const pass = await store.mint(burned.grant.label, "studio");
      redeemFailures.clear(key);
      res.status(201).json({ token: pass.token, label: pass.grant.label });
    } catch {
      // The invite is already spent; best-effort un-burn so the guest can retry.
      try {
        await store.restore(burned.grant.id);
      } catch (err) {
        console.error("redeem: failed to restore burned invite", burned.grant.id, err);
      }
      res.status(503).json({ error: "channel unavailable" });
    }
  });

  return router;
}
