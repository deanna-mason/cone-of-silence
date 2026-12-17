// Studio Home "Standing Orders" card (Exhibit A). Self-contained component:
// studio name, line-status lamp, Enter the Studio (Initiate Contact idiom,
// full-page load), and Transfer of Custody device handoff (copyable invite link
// + a UI-only burn countdown — NOT a server-enforced one-time use).
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { fireEvent } from "@testing-library/dom";
import StandingOrders from "@/components/StandingOrders";
import { buildInviteLink, type RoomKeys } from "@/lib/roomLink";
import { setStudioName } from "@/lib/studioRoom";

const ID = "A".repeat(22);
const SECRET = "B".repeat(22);
const ROOM: RoomKeys = { roomId: ID, secret: SECRET };

afterEach(cleanup);

beforeEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});

test("shows a themed placeholder name when none is set", () => {
  render(<StandingOrders room={ROOM} />);
  expect(screen.getByText(/standing studio/i)).toBeDefined();
});

test("shows the custom studio name when one is set", () => {
  setStudioName("Night Desk");
  render(<StandingOrders room={ROOM} />);
  expect(screen.getByText(/night desk/i)).toBeDefined();
});

// The line-status lamp was deleted 2026-08-05: "Line: quiet — standing by" was
// hardcoded, so the dot reported a state nothing ever measured. What is left in
// the card must be facts that are actually read.
test("renders the Enter the Studio CTA and no invented line telemetry", () => {
  render(<StandingOrders room={ROOM} />);
  expect(screen.getByRole("button", { name: /enter the studio/i })).toBeDefined();
  expect(screen.queryByText(/standing by/i)).toBeNull();
  expect(screen.getByText(/room for 4/i)).toBeDefined();
});

// The app keeps no record of when the studio is used (12/2026).
test("shows no last-convened time and deletes the legacy stamp on mount", () => {
  localStorage.setItem("cos-studio-last-convened", "2026-12-04T15:55:00.000Z");
  render(<StandingOrders room={ROOM} />);
  expect(screen.queryByText(/convened/i)).toBeNull();
  expect(localStorage.getItem("cos-studio-last-convened")).toBeNull();
});

test("Enter the Studio records nothing and does a full-page load to the room link", () => {
  const assign = vi.fn();
  Object.defineProperty(window, "location", {
    configurable: true,
    value: { ...window.location, origin: "https://coneofsilence.app", assign },
  });
  render(<StandingOrders room={ROOM} />);
  const before = { ...localStorage };
  fireEvent.click(screen.getByRole("button", { name: /enter the studio/i }));
  expect({ ...localStorage }).toEqual(before);
  expect(assign).toHaveBeenCalledWith(buildInviteLink(ROOM, "https://coneofsilence.app"));
});

test("Transfer of Custody reveals a copyable invite link with a burn countdown", async () => {
  const writeText = vi.fn(async () => {});
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
  Object.defineProperty(window, "location", {
    configurable: true,
    value: { ...window.location, origin: "https://coneofsilence.app" },
  });

  render(<StandingOrders room={ROOM} />);
  // Default: a bordered handoff button, no code shown yet.
  const handoff = screen.getByRole("button", { name: /hand off to another device/i });
  expect(screen.queryByText(/burns in/i)).toBeNull();

  fireEvent.click(handoff);
  expect(await screen.findByText(/burns in/i)).toBeDefined();

  fireEvent.click(screen.getByRole("button", { name: /copy link/i }));
  await waitFor(() =>
    expect(writeText).toHaveBeenCalledWith(buildInviteLink(ROOM, "https://coneofsilence.app")),
  );
});

test("a blocked clipboard swaps the button label to a visible failure state, not a silent no-op", async () => {
  const writeText = vi.fn(async () => {
    throw new DOMException("write permission denied", "NotAllowedError");
  });
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
  Object.defineProperty(window, "location", {
    configurable: true,
    value: { ...window.location, origin: "https://coneofsilence.app" },
  });

  render(<StandingOrders room={ROOM} />);
  fireEvent.click(screen.getByRole("button", { name: /hand off to another device/i }));
  await screen.findByText(/burns in/i);

  fireEvent.click(screen.getByRole("button", { name: /copy link/i }));
  await waitFor(() => expect(writeText).toHaveBeenCalled());

  expect(await screen.findByRole("button", { name: /copy failed/i })).toBeDefined();
  expect(screen.queryByRole("button", { name: /^copy link$/i })).toBeNull();
});

// A co-host used the hand-off link every visit because the panel called it "the
// only way onto another device". It is one call only; a regular device needs
// its own studio invite, and the panel must say so before and after opening.
test("hand-off copy points a regular device at its own studio invite", () => {
  render(<StandingOrders room={ROOM} />);
  expect(screen.queryByText(/only way onto another/i)).toBeNull();
  expect(screen.getByText(/needs its own studio invite/i)).toBeDefined();
  fireEvent.click(screen.getByRole("button", { name: /hand off to another device/i }));
  expect(screen.getByText(/does not keep the studio/i)).toBeDefined();
});
