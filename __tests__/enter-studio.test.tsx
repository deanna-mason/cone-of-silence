// Lobby "Enter Studio" button: walks into the pinned room with a full-page load
// and records nothing about the visit. It also deletes the "last convened"
// timestamp older builds stored, since it is one of the two surfaces that wrote it.
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { fireEvent } from "@testing-library/dom";
import EnterStudio from "@/components/EnterStudio";
import { buildRoomHash, type RoomKeys } from "@/lib/roomLink";

const ROOM: RoomKeys = { roomId: "A".repeat(22), secret: "B".repeat(22) };
const LEGACY = "cos-studio-last-convened";

afterEach(cleanup);
beforeEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});

test("deletes the legacy last-convened stamp on mount", () => {
  localStorage.setItem(LEGACY, "2026-12-04T15:55:00.000Z");
  localStorage.setItem("cos-studio-name", "Night Desk");
  render(<EnterStudio room={ROOM} name="Night Desk" />);
  expect(localStorage.getItem(LEGACY)).toBeNull();
  expect(localStorage.getItem("cos-studio-name")).toBe("Night Desk");
});

test("entering writes nothing to storage and does a full-page load", () => {
  const assign = vi.fn();
  Object.defineProperty(window, "location", {
    configurable: true,
    value: { ...window.location, assign },
  });
  render(<EnterStudio room={ROOM} name={null} />);
  const before = { ...localStorage };
  fireEvent.click(screen.getByRole("button", { name: /enter studio/i }));
  expect({ ...localStorage }).toEqual(before);
  expect(assign).toHaveBeenCalledWith(`/room${buildRoomHash(ROOM)}`);
});
