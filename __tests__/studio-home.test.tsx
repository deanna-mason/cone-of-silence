// Studio home (flow B): a host holding a studio pass who has pinned a standing room sees an
// "Enter the Studio" card. Entering is a FULL page load (window.location.assign
// — the hash-navigation rule), never the client router.
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { fireEvent } from "@testing-library/dom";
import StudioPage from "@/app/studio/page";
import { buildInviteLink, type RoomKeys } from "@/lib/roomLink";

const ID = "A".repeat(22);
const SECRET = "B".repeat(22);
const KEYS: RoomKeys = { roomId: ID, secret: SECRET };

const PASS = "p".repeat(22);

function seedPass() {
  localStorage.setItem("cos-studio-token", PASS);
}

// vitest globals are off — auto-cleanup never registers; unmount explicitly.
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

beforeEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});

test("session + pinned room → Enter the Studio card renders", async () => {
  seedPass();
  localStorage.setItem("cos-studio-room", JSON.stringify(KEYS));
  render(<StudioPage />);
  expect(await screen.findByRole("button", { name: /enter the studio/i })).toBeDefined();
});

test("session but no pinned room → no Enter the Studio card", async () => {
  seedPass();
  render(<StudioPage />);
  // The dormant card renders, proving the page mounted.
  await screen.findByText(/no standing studio/i);
  expect(screen.queryByRole("button", { name: /enter the studio/i })).toBeNull();
});

// Discoverability (2026-08-05 defect 2): the standing-studio feature used to be
// reachable ONLY from a green room, and the page that HOSTS the result said
// nothing about it — a closed loop with no entrance. An unpinned host now gets
// a dormant card explaining what a standing studio is and how to pin one.
test("no pinned room → the dormant No Standing Studio card says to ask for a new invite", async () => {
  seedPass();
  render(<StudioPage />);
  expect(await screen.findByText(/no standing studio/i)).toBeDefined();
  expect(screen.getByText(/ask for a new studio invite/i)).toBeDefined();
});

test("pinned room → the live card renders and the dormant one does not", async () => {
  seedPass();
  localStorage.setItem("cos-studio-room", JSON.stringify(KEYS));
  render(<StudioPage />);
  expect(await screen.findByRole("button", { name: /enter the studio/i })).toBeDefined();
  expect(screen.queryByText(/no standing studio/i)).toBeNull();
});

// Release: clearStudioRoom() shipped with no UI at all, so the one secret
// docs/security-model.md calls out as persisted had no user-facing exit.
// Two-step, because releasing loses the room unless the host still holds the link.
test("Release this studio arms rather than releasing on the first click", async () => {
  seedPass();
  localStorage.setItem("cos-studio-room", JSON.stringify(KEYS));
  render(<StudioPage />);

  fireEvent.click(await screen.findByRole("button", { name: /release this studio/i }));

  // Armed: warns, and offers a way back out. Nothing written yet.
  expect(screen.getByRole("button", { name: /^release it$/i })).toBeDefined();
  expect(screen.getByRole("button", { name: /^keep /i })).toBeDefined();
  expect(localStorage.getItem("cos-studio-room")).not.toBeNull();
});

test("backing out of the release leaves the studio pinned", async () => {
  seedPass();
  localStorage.setItem("cos-studio-room", JSON.stringify(KEYS));
  render(<StudioPage />);

  fireEvent.click(await screen.findByRole("button", { name: /release this studio/i }));
  fireEvent.click(screen.getByRole("button", { name: /^keep /i }));

  expect(localStorage.getItem("cos-studio-room")).not.toBeNull();
  expect(screen.getByRole("button", { name: /enter the studio/i })).toBeDefined();
});

// The subscription is what makes this work without a reload — app/studio/page.tsx
// owns the read, StandingOrders performs the release.
test("confirming the release clears the studio and falls back to the dormant card in place", async () => {
  seedPass();
  localStorage.setItem("cos-studio-room", JSON.stringify(KEYS));
  render(<StudioPage />);

  fireEvent.click(await screen.findByRole("button", { name: /release this studio/i }));
  fireEvent.click(screen.getByRole("button", { name: /^release it$/i }));

  expect(localStorage.getItem("cos-studio-room")).toBeNull();
  expect(screen.queryByRole("button", { name: /enter the studio/i })).toBeNull();
  expect(screen.getByText(/no standing studio/i)).toBeDefined();
});

test("Enter the Studio does a full-page load to the pinned room link", async () => {
  seedPass();
  localStorage.setItem("cos-studio-room", JSON.stringify(KEYS));
  const assign = vi.fn();
  Object.defineProperty(window, "location", {
    configurable: true,
    value: { ...window.location, origin: "https://coneofsilence.app", assign },
  });

  render(<StudioPage />);
  const enter = await screen.findByRole("button", { name: /enter the studio/i });
  fireEvent.click(enter);

  expect(assign).toHaveBeenCalledWith(buildInviteLink(KEYS, "https://coneofsilence.app"));
});

test("pass + pin → Standing Orders only: no take-label field (asked in the room), no file input, no Library", async () => {
  seedPass();
  localStorage.setItem("cos-studio-room", JSON.stringify(KEYS));
  const { container } = render(<StudioPage />);
  expect(await screen.findByRole("button", { name: /enter the studio/i })).toBeDefined();
  expect(screen.queryByLabelText(/your name on takes/i)).toBeNull();
  expect(container.querySelector('input[type="file"]')).toBeNull();
  expect(screen.queryByText(/library/i)).toBeNull();
});

test("no pass → invite-only notice and no Standing Orders", async () => {
  localStorage.setItem("cos-studio-room", JSON.stringify(KEYS));
  render(<StudioPage />);
  expect(await screen.findByText("The studio is invite-only.")).toBeDefined();
  expect(screen.queryByRole("button", { name: /enter the studio/i })).toBeNull();
  expect(screen.queryByText(/standing orders/i)).toBeNull();
});

test("pass but no pin → the no-studio-room wording", async () => {
  seedPass();
  render(<StudioPage />);
  expect(
    await screen.findByText(
      "Your studio pass is here, but this browser has no studio room. Ask for a new studio invite.",
    ),
  ).toBeDefined();
});
