// Studio-home pin (flow B): the standing podcast room a studio-pass holder returns
// to. RoomKeys live in localStorage under `cos-studio-room`, TOKEN_RE-validated
// on read (garbage tolerated → null), mirroring lib/createToken.ts. The E2EE
// secret it carries never reaches any server.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  clearStudioRoom,
  forgetLastConvened,
  pinStudioRoom,
  readStudioName,
  readStudioRoom,
  readStudioRoomSnapshot,
  setStudioName,
  subscribeStudioRoom,
} from "@/lib/studioRoom";
import type { RoomKeys } from "@/lib/roomLink";

const ID = "A".repeat(22); // 22 base64url chars
const SECRET = "B".repeat(22);
const KEYS: RoomKeys = { roomId: ID, secret: SECRET };

// A genuinely different room — used for the replace/reset semantics below.
const OTHER_ID = "C".repeat(22);
const OTHER_KEYS: RoomKeys = { roomId: OTHER_ID, secret: "D".repeat(22) };

beforeEach(() => localStorage.clear());
afterEach(() => localStorage.clear());

describe("pin/read round-trip", () => {
  it("reads back exactly what was pinned", () => {
    pinStudioRoom(KEYS);
    expect(readStudioRoom()).toEqual(KEYS);
  });

  it("clear removes the pin", () => {
    pinStudioRoom(KEYS);
    clearStudioRoom();
    expect(readStudioRoom()).toBeNull();
  });

  it("reads null when nothing is pinned", () => {
    expect(readStudioRoom()).toBeNull();
  });
});

describe("validation on pin", () => {
  it("refuses to pin a malformed roomId", () => {
    pinStudioRoom({ roomId: "too-short", secret: SECRET });
    expect(readStudioRoom()).toBeNull();
  });

  it("refuses to pin a malformed secret", () => {
    pinStudioRoom({ roomId: ID, secret: "not valid!!" });
    expect(readStudioRoom()).toBeNull();
  });
});

describe("garbage tolerance on read", () => {
  it("tolerates non-JSON", () => {
    localStorage.setItem("cos-studio-room", "{not json");
    expect(readStudioRoom()).toBeNull();
  });

  it("tolerates missing fields", () => {
    localStorage.setItem("cos-studio-room", JSON.stringify({ roomId: ID }));
    expect(readStudioRoom()).toBeNull();
  });

  it("tolerates a stored value that fails TOKEN_RE", () => {
    localStorage.setItem(
      "cos-studio-room",
      JSON.stringify({ roomId: "☠", secret: SECRET }),
    );
    expect(readStudioRoom()).toBeNull();
  });
});

describe("studio name", () => {
  it("round-trips an editable name", () => {
    setStudioName("Night Desk");
    expect(readStudioName()).toBe("Night Desk");
  });

  it("is null when unset", () => {
    expect(readStudioName()).toBeNull();
  });

  it("trims, and an all-whitespace name clears it", () => {
    setStudioName("  Cold Open  ");
    expect(readStudioName()).toBe("Cold Open");
    setStudioName("   ");
    expect(readStudioName()).toBeNull();
  });
});

// The app no longer records when the studio is entered. Older builds left a
// timestamp under this key; it is deleted, never written or read.
describe("legacy last-convened stamp", () => {
  const LEGACY = "cos-studio-last-convened";

  it("forgetLastConvened removes the legacy key and leaves the studio alone", () => {
    pinStudioRoom(KEYS);
    setStudioName("Night Desk");
    localStorage.setItem(LEGACY, "2026-12-04T15:55:00.000Z");

    forgetLastConvened();

    expect(localStorage.getItem(LEGACY)).toBeNull();
    expect(readStudioRoom()).toEqual(KEYS);
    expect(readStudioName()).toBe("Night Desk");
  });

  it("is a no-op when there is nothing to remove", () => {
    expect(() => forgetLastConvened()).not.toThrow();
    expect(localStorage.getItem(LEGACY)).toBeNull();
  });

  it("clearStudioRoom also removes it", () => {
    pinStudioRoom(KEYS);
    localStorage.setItem(LEGACY, "2026-12-04T15:55:00.000Z");
    clearStudioRoom();
    expect(localStorage.getItem(LEGACY)).toBeNull();
  });
});

// Defect 5 (2026-08-05 review): clearStudioRoom() has always cleared the name
// alongside the room, but pinStudioRoom() did not — so replacing your standing
// studio left the OLD studio's name attached to the NEW room. Fixed at the store so it holds for every
// caller (green room AND the lobby's studio-invite arrival path), not just
// whichever surface remembered to clean up.
describe("name follows the room", () => {
  it("pinning a DIFFERENT room clears the previous studio's name", () => {
    pinStudioRoom(KEYS);
    setStudioName("Night Desk");

    pinStudioRoom(OTHER_KEYS);

    expect(readStudioRoom()).toEqual(OTHER_KEYS);
    expect(readStudioName()).toBeNull();
  });

  it("re-pinning the SAME room preserves its name", () => {
    pinStudioRoom(KEYS);
    setStudioName("Night Desk");

    pinStudioRoom(KEYS);

    expect(readStudioName()).toBe("Night Desk");
  });

  it("re-pinning the same roomId with a re-keyed secret is the same studio, not a new one", () => {
    pinStudioRoom(KEYS);
    setStudioName("Night Desk");

    pinStudioRoom({ roomId: ID, secret: "E".repeat(22) });

    expect(readStudioName()).toBe("Night Desk");
  });

  it("a refused (malformed) pin never disturbs the existing studio", () => {
    pinStudioRoom(KEYS);
    setStudioName("Night Desk");

    pinStudioRoom({ roomId: "too-short", secret: SECRET });

    expect(readStudioRoom()).toEqual(KEYS);
    expect(readStudioName()).toBe("Night Desk");
  });
});

// The pin is read through useSyncExternalStore in both app/studio/page.tsx and
// the green room. Without a real subscription, a release performed in a child
// component never re-renders the parent that owns the read.
describe("room subscription", () => {
  it("notifies subscribers when a room is pinned", () => {
    let calls = 0;
    const unsubscribe = subscribeStudioRoom(() => calls++);

    pinStudioRoom(KEYS);

    expect(calls).toBe(1);
    unsubscribe();
  });

  it("notifies subscribers when the room is released", () => {
    pinStudioRoom(KEYS);
    let calls = 0;
    const unsubscribe = subscribeStudioRoom(() => calls++);

    clearStudioRoom();

    expect(calls).toBe(1);
    unsubscribe();
  });

  it("stops delivering after unsubscribe", () => {
    let calls = 0;
    const unsubscribe = subscribeStudioRoom(() => calls++);
    unsubscribe();

    pinStudioRoom(KEYS);

    expect(calls).toBe(0);
  });

  it("snapshot returns the new value after a change and the SAME reference when nothing changed", () => {
    pinStudioRoom(KEYS);
    const first = readStudioRoomSnapshot();
    expect(first).toEqual(KEYS);
    // Referential stability is what useSyncExternalStore requires of
    // getSnapshot — a fresh parse every call would loop the render.
    expect(readStudioRoomSnapshot()).toBe(first);

    pinStudioRoom(OTHER_KEYS);
    const second = readStudioRoomSnapshot();
    expect(second).toEqual(OTHER_KEYS);
    expect(second).not.toBe(first);

    clearStudioRoom();
    expect(readStudioRoomSnapshot()).toBeNull();
  });
});
