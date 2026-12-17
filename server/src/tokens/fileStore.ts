import { randomUUID } from "node:crypto";
import { chmod, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { generateToken, hashToken } from "./crypto.js";
import {
  Grant,
  GrantNotFoundError,
  StoreUnavailableError,
  TokenKind,
  TokenStore,
  VerifyResult,
} from "./types.js";

interface StoredGrant extends Grant {
  tokenHash: string;
}

/** On-disk shape. Deliberately holds no record of when anything was used. */
interface FileShape {
  grants: StoredGrant[];
}

const STORED_KEYS = ["createdOn", "id", "kind", "label", "revoked", "tokenHash", "used"].join();

/** UTC calendar day only — the time of day is never stored. */
function utcDay(): string {
  return new Date().toISOString().slice(0, 10);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Normalizes one stored row to the current shape. Legacy rows carried
 * createdAt/lastUsedAt/revokedAt timestamps; those are reduced to the day the
 * token was made plus revoked/used flags, and the timestamps are dropped.
 * Returns null if the row can't be interpreted.
 */
function normalizeRow(row: unknown): { grant: StoredGrant; changed: boolean } | null {
  if (!isRecord(row)) return null;
  // Legacy kinds: missing kind was room-creation; "signup" became studio-invite.
  const rawKind = row.kind as string | undefined;
  const kind = (rawKind === "signup" ? "studio-invite" : rawKind ?? "room-creation") as TokenKind;

  const createdOn =
    typeof row.createdOn === "string"
      ? row.createdOn
      : typeof row.createdAt === "string"
        ? row.createdAt.slice(0, 10)
        : null;
  if (createdOn === null) return null;

  const revoked = typeof row.revoked === "boolean" ? row.revoked : row.revokedAt != null;
  const used =
    typeof row.used === "boolean"
      ? row.used
      : kind === "studio-invite" && row.revokedAt != null && row.lastUsedAt != null;

  const grant: StoredGrant = {
    id: row.id as string,
    label: row.label as string,
    kind,
    tokenHash: row.tokenHash as string,
    createdOn,
    revoked,
    used,
  };
  const changed = Object.keys(row).sort().join() !== STORED_KEYS || rawKind !== kind;
  return { grant, changed };
}

/** JSON-file allowlist. Post-class default; also the networkless test double. */
export class FileTokenStore implements TokenStore {
  private constructor(
    private readonly path: string,
    private data: FileShape,
  ) {}

  static async open(path: string): Promise<FileTokenStore> {
    let raw: string;
    try {
      raw = await readFile(path, "utf8");
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") {
        return new FileTokenStore(path, { grants: [] });
      }
      throw new StoreUnavailableError(
        `failed to read token store at ${path}: ${(err as Error).message}`,
      );
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch (err) {
      throw new StoreUnavailableError(
        `token store at ${path} contains invalid JSON: ${(err as Error).message}`,
      );
    }

    if (!isRecord(parsed) || !Array.isArray(parsed.grants)) {
      throw new StoreUnavailableError(
        `token store at ${path} has an unexpected shape`,
      );
    }

    // Anything besides `grants` at the top level (the legacy `events` log) is dropped.
    let migrated = Object.keys(parsed).some((k) => k !== "grants");
    const grants: StoredGrant[] = [];
    for (const row of parsed.grants) {
      const normalized = normalizeRow(row);
      if (!normalized) {
        throw new StoreUnavailableError(
          `token store at ${path} has an unexpected shape`,
        );
      }
      grants.push(normalized.grant);
      migrated ||= normalized.changed;
    }

    const store = new FileTokenStore(path, { grants });
    // Rewrite immediately so legacy timing data is wiped from disk at startup,
    // not left behind until the next mutation.
    if (migrated) await store.save();
    return store;
  }

  private async save(): Promise<void> {
    try {
      await mkdir(dirname(this.path), { recursive: true, mode: 0o700 });
      const tmp = `${this.path}.tmp`;
      await writeFile(tmp, JSON.stringify(this.data, null, 2), {
        mode: 0o600,
      });
      // writeFile's mode only applies on create: a stale .tmp left by a crash
      // could carry looser permissions into the renamed file.
      await chmod(tmp, 0o600);
      await rename(tmp, this.path); // atomic — no torn files on crash
    } catch (err) {
      throw new StoreUnavailableError(
        `failed to write token store at ${this.path}: ${(err as Error).message}`,
      );
    }
  }

  private mustFind(id: string): StoredGrant {
    const grant = this.data.grants.find((g) => g.id === id);
    if (!grant) throw new GrantNotFoundError(id);
    return grant;
  }

  private static toPublic({ tokenHash: _hash, ...grant }: StoredGrant): Grant {
    return grant;
  }

  /** Read-only: never writes to disk and never records when a token was used. */
  async verify(
    token: string,
    opts?: { kind?: TokenKind | readonly TokenKind[] },
  ): Promise<VerifyResult> {
    const hash = hashToken(token);
    const grant = this.data.grants.find((g) => g.tokenHash === hash);
    if (!grant) return { ok: false, reason: "invalid" };
    if (grant.revoked) return { ok: false, reason: "revoked" };
    const allowed = [opts?.kind ?? "room-creation"].flat();
    if (!allowed.includes(grant.kind)) return { ok: false, reason: "invalid" };
    return { ok: true, grant: FileTokenStore.toPublic(grant) };
  }

  async mint(
    label: string,
    kind: TokenKind = "room-creation",
  ): Promise<{ token: string; grant: Grant }> {
    const token = generateToken();
    const grant: StoredGrant = {
      id: randomUUID(),
      label,
      kind,
      tokenHash: hashToken(token),
      createdOn: utcDay(),
      revoked: false,
      used: false,
    };
    this.data.grants.push(grant);
    await this.save();
    return { token, grant: FileTokenStore.toPublic(grant) };
  }

  async redeem(token: string): Promise<VerifyResult> {
    const hash = hashToken(token);
    const grant = this.data.grants.find((g) => g.tokenHash === hash);
    if (!grant || grant.kind !== "studio-invite") return { ok: false, reason: "invalid" };
    if (grant.revoked) return { ok: false, reason: "revoked" };
    grant.revoked = true;
    grant.used = true;
    await this.save();
    return { ok: true, grant: FileTokenStore.toPublic(grant) };
  }

  async list(): Promise<Grant[]> {
    return this.data.grants.map(FileTokenStore.toPublic);
  }

  async relabel(id: string, label: string): Promise<Grant> {
    const grant = this.mustFind(id);
    grant.label = label;
    await this.save();
    return FileTokenStore.toPublic(grant);
  }

  async revoke(id: string): Promise<Grant> {
    const grant = this.mustFind(id);
    grant.revoked = true;
    await this.save();
    return FileTokenStore.toPublic(grant);
  }

  async restore(id: string): Promise<Grant> {
    const grant = this.mustFind(id);
    grant.revoked = false;
    grant.used = false;
    await this.save();
    return FileTokenStore.toPublic(grant);
  }

  async purge(id: string): Promise<void> {
    this.mustFind(id);
    this.data.grants = this.data.grants.filter((g) => g.id !== id);
    await this.save();
  }
}
