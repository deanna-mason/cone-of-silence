import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildStudioInviteLink,
  burnStudioPass,
  isInStudio,
  parseStudioInviteHash,
  readStudioPass,
  redeemStudioInvite,
  storeStudioPass,
  subscribeStudioPass,
  tokenForRoom,
} from "@/lib/studioPass";
import { pinStudioRoom, readStudioRoom } from "@/lib/studioRoom";
import { storeCreateToken, readCreateToken } from "@/lib/createToken";

const ID = "A".repeat(22);
const SECRET = "B".repeat(22);
const PASS = "P".repeat(22);
const HOST = "H".repeat(22);
const INVITE = "I".repeat(22);
const OTHER = "C".repeat(22);

beforeEach(() => localStorage.clear());
afterEach(() => {
  localStorage.clear();
  vi.unstubAllGlobals();
});

describe("tokenForRoom / isInStudio", () => {
  it("returns the pass for the pinned studio room with no host token", () => {
    pinStudioRoom({ roomId: ID, secret: SECRET });
    storeStudioPass(PASS);
    expect(tokenForRoom(ID)).toBe(PASS);
    expect(isInStudio(ID)).toBe(true);
  });
  it("returns null for another room with no host token", () => {
    pinStudioRoom({ roomId: ID, secret: SECRET });
    storeStudioPass(PASS);
    expect(tokenForRoom(OTHER)).toBeNull();
    expect(isInStudio(OTHER)).toBe(false);
    expect(isInStudio(undefined)).toBe(false);
  });
  it("returns the host token for another room", () => {
    pinStudioRoom({ roomId: ID, secret: SECRET });
    storeStudioPass(PASS);
    storeCreateToken(HOST);
    expect(tokenForRoom(OTHER)).toBe(HOST);
    expect(tokenForRoom(ID)).toBe(PASS);
  });
  it("is not in studio without a pass", () => {
    pinStudioRoom({ roomId: ID, secret: SECRET });
    expect(isInStudio(ID)).toBe(false);
  });
});

describe("invite hash", () => {
  it("round-trips", () => {
    const link = buildStudioInviteLink(INVITE, { roomId: ID, secret: SECRET }, "https://x.test");
    expect(link).toBe(`https://x.test/#studio=${INVITE}&r=${ID}&s=${SECRET}`);
    expect(parseStudioInviteHash(link.slice(link.indexOf("#")))).toEqual({
      invite: INVITE,
      room: { roomId: ID, secret: SECRET },
    });
  });
  it("rejects missing r or s and short tokens", () => {
    expect(parseStudioInviteHash(`#studio=${INVITE}&s=${SECRET}`)).toBeNull();
    expect(parseStudioInviteHash(`#studio=${INVITE}&r=${ID}`)).toBeNull();
    expect(parseStudioInviteHash(`#studio=short&r=${ID}&s=${SECRET}`)).toBeNull();
  });
});

describe("redeemStudioInvite", () => {
  const mock = (impl: () => unknown) => vi.stubGlobal("fetch", vi.fn(impl));
  it("201 -> ok with pass, body is exactly { token }", async () => {
    const f = vi.fn(async () => new Response(JSON.stringify({ token: PASS, label: "x" }), { status: 201 }));
    vi.stubGlobal("fetch", f);
    expect(await redeemStudioInvite(INVITE)).toEqual({ ok: true, pass: PASS });
    const init = (f.mock.calls[0] as unknown as [string, RequestInit])[1];
    expect(init.body).toBe(JSON.stringify({ token: INVITE }));
  });
  it("401 -> used", async () => {
    mock(async () => new Response("{}", { status: 401 }));
    expect(await redeemStudioInvite(INVITE)).toEqual({ ok: false, reason: "used" });
  });
  it("429/503 -> unreachable", async () => {
    mock(async () => new Response("{}", { status: 429 }));
    expect(await redeemStudioInvite(INVITE)).toEqual({ ok: false, reason: "unreachable" });
    mock(async () => new Response("{}", { status: 503 }));
    expect(await redeemStudioInvite(INVITE)).toEqual({ ok: false, reason: "unreachable" });
  });
  it("throw -> unreachable", async () => {
    mock(async () => {
      throw new Error("net");
    });
    expect(await redeemStudioInvite(INVITE)).toEqual({ ok: false, reason: "unreachable" });
  });
  it("201 with a malformed pass -> unreachable", async () => {
    mock(async () => new Response(JSON.stringify({ token: "bad" }), { status: 201 }));
    expect(await redeemStudioInvite(INVITE)).toEqual({ ok: false, reason: "unreachable" });
  });
});

describe("burnStudioPass", () => {
  it("clears pass and studio room but not the host token; notifies", () => {
    pinStudioRoom({ roomId: ID, secret: SECRET });
    storeStudioPass(PASS);
    storeCreateToken(HOST);
    const cb = vi.fn();
    const unsub = subscribeStudioPass(cb);
    burnStudioPass();
    unsub();
    expect(readStudioPass()).toBeNull();
    expect(readStudioRoom()).toBeNull();
    expect(readCreateToken()).toBe(HOST);
    expect(cb).toHaveBeenCalled();
  });
});
