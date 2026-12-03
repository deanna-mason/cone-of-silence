// lib/studioPass.ts
// Studio pass: a durable credential redeemed from a one-time studio invite
// (#studio=<invite>&r=<id>&s=<secret>). Lives in localStorage — convenience,
// never authority; the server re-verifies on every create. Tokens travel only
// in request bodies/fragments, and room secrets never reach the server.

import { API_URL } from "./config";
import { readCreateToken } from "./createToken";
import { TOKEN_RE, type RoomKeys } from "./roomLink";
import { clearStudioRoom, readStudioRoom } from "./studioRoom";

const STORAGE_KEY = "cos-studio-token";

const subscribers = new Set<() => void>();

export function subscribeStudioPass(cb: () => void): () => void {
  subscribers.add(cb);
  return () => {
    subscribers.delete(cb);
  };
}

function notify(): void {
  subscribers.forEach((cb) => cb());
}

export function readStudioPass(): string | null {
  try {
    const t = localStorage.getItem(STORAGE_KEY);
    return t && TOKEN_RE.test(t) ? t : null;
  } catch {
    return null;
  }
}

export function storeStudioPass(t: string): void {
  if (!TOKEN_RE.test(t)) return;
  try {
    localStorage.setItem(STORAGE_KEY, t);
  } catch {
    // storage unavailable — the pass just won't persist on this browser
  }
  notify();
}

/** Local shred: removes the pass and the pinned studio room it unlocked. */
export function burnStudioPass(): void {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // ignore
  }
  clearStudioRoom();
  notify();
}

export function parseStudioInviteHash(hash: string): { invite: string; room: RoomKeys } | null {
  const params = new URLSearchParams(hash.replace(/^#/, ""));
  const invite = params.get("studio") ?? "";
  const roomId = params.get("r") ?? "";
  const secret = params.get("s") ?? "";
  if (!TOKEN_RE.test(invite) || !TOKEN_RE.test(roomId) || !TOKEN_RE.test(secret)) return null;
  return { invite, room: { roomId, secret } };
}

export function buildStudioInviteLink(invite: string, room: RoomKeys, origin: string): string {
  return `${origin}/#studio=${invite}&r=${room.roomId}&s=${room.secret}`;
}

export async function redeemStudioInvite(
  invite: string,
): Promise<{ ok: true; pass: string } | { ok: false; reason: "used" | "unreachable" }> {
  try {
    const res = await fetch(`${API_URL}/tokens/redeem`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: invite }),
    });
    if (res.status === 401) return { ok: false, reason: "used" };
    if (!res.ok) return { ok: false, reason: "unreachable" };
    const data = (await res.json()) as { token?: unknown };
    if (typeof data.token !== "string" || !TOKEN_RE.test(data.token)) {
      return { ok: false, reason: "unreachable" };
    }
    return { ok: true, pass: data.token };
  } catch {
    return { ok: false, reason: "unreachable" };
  }
}

/** The pass only authorises the pinned studio room; every other room uses the host token. */
export function tokenForRoom(roomId: string): string | null {
  const pass = readStudioPass();
  if (pass && readStudioRoom()?.roomId === roomId) return pass;
  return readCreateToken();
}

export function isInStudio(roomId: string | undefined): boolean {
  if (!roomId || !readStudioPass()) return false;
  return readStudioRoom()?.roomId === roomId;
}
