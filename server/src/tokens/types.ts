export type TokenKind = "room-creation" | "studio-invite" | "studio";

export interface Grant {
  id: string;
  label: string;
  kind: TokenKind;
  /** UTC calendar day the token was minted, "YYYY-MM-DD". Deliberately no time of day. */
  createdOn: string;
  revoked: boolean;
  /** True only for a studio-invite that was redeemed (a used invite is also revoked). */
  used: boolean;
}

export type VerifyResult =
  | { ok: true; grant: Grant }
  | { ok: false; reason: "invalid" | "revoked" };

export class GrantNotFoundError extends Error {
  constructor(id: string) {
    super(`no grant with id ${id}`);
    this.name = "GrantNotFoundError";
  }
}

/** Store backend unreachable — callers must fail CLOSED. */
export class StoreUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StoreUnavailableError";
  }
}

export interface TokenStore {
  /** Read-only validity check: never writes, never records when a token was used. */
  verify(token: string, opts?: { kind?: TokenKind | readonly TokenKind[] }): Promise<VerifyResult>;
  /** Returns the plaintext token exactly once; only its hash is stored. */
  mint(label: string, kind?: TokenKind): Promise<{ token: string; grant: Grant }>;
  /** Single-use burn of an active studio-invite token; wrong kind or already-used → ok:false. */
  redeem(token: string): Promise<VerifyResult>;
  list(): Promise<Grant[]>;
  relabel(id: string, label: string): Promise<Grant>;
  revoke(id: string): Promise<Grant>;
  /** Clears revoked and used (un-burns an invite when minting its pass failed). */
  restore(id: string): Promise<Grant>;
  purge(id: string): Promise<void>;
}
