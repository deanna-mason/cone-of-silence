// Lobby arrival via a one-time studio invite: #studio=<t>&r=<id>&s=<secret>.
import { StrictMode } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import LobbyPage from "@/app/page";

const INVITE = "i".repeat(22);
const PASS = "p".repeat(22);
const ROOM_ID = "A".repeat(22);
const SECRET = "B".repeat(22);
const HASH = `#studio=${INVITE}&r=${ROOM_ID}&s=${SECRET}`;

function stubLocation(hash: string) {
  Object.defineProperty(window, "location", {
    configurable: true,
    value: {
      ...window.location,
      origin: "https://coneofsilence.app",
      pathname: "/",
      search: "",
      hash,
      assign: vi.fn(),
    },
  });
}

function mockFetch(handler: (url: string) => { status: number; body?: unknown }) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      const { status, body } = handler(String(url));
      return { ok: status >= 200 && status < 300, status, json: async () => body } as Response;
    }),
  );
}

afterEach(cleanup);

beforeEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  stubLocation(HASH);
});

test("a redeemed invite stores the pass, pins the room, scrubs the hash and shows Enter Studio", async () => {
  mockFetch((url) =>
    url.includes("/tokens/redeem")
      ? { status: 201, body: { token: PASS } }
      : { status: 200, body: { valid: true } },
  );
  const replace = vi.spyOn(history, "replaceState");
  render(<LobbyPage />);
  await screen.findByRole("button", { name: /enter studio/i });
  expect(localStorage.getItem("cos-studio-token")).toBe(PASS);
  expect(JSON.parse(localStorage.getItem("cos-studio-room")!)).toEqual({
    roomId: ROOM_ID,
    secret: SECRET,
  });
  expect(replace).toHaveBeenCalled();
});

test("an already-used invite says so and stores nothing", async () => {
  mockFetch(() => ({ status: 401 }));
  render(<LobbyPage />);
  await screen.findByText("This studio invite has already been used. Ask for a new one.");
  expect(localStorage.getItem("cos-studio-token")).toBeNull();
  expect(localStorage.getItem("cos-studio-room")).toBeNull();
  expect(screen.queryByRole("button", { name: /enter studio/i })).toBeNull();
});

test("an unreachable server keeps the hash so a reload can retry", async () => {
  mockFetch(() => ({ status: 500 }));
  const replace = vi.spyOn(history, "replaceState");
  render(<LobbyPage />);
  await screen.findByText("Couldn't reach the server. Try the link again.");
  expect(localStorage.getItem("cos-studio-token")).toBeNull();
  expect(localStorage.getItem("cos-studio-room")).toBeNull();
  expect(replace).not.toHaveBeenCalled();
  await waitFor(() => expect(window.location.hash).toBe(HASH));
});

test("under StrictMode the single-use invite is redeemed exactly once", async () => {
  mockFetch((url) =>
    url.includes("/tokens/redeem")
      ? { status: 201, body: { token: PASS } }
      : { status: 200, body: { valid: true } },
  );
  render(
    <StrictMode>
      <LobbyPage />
    </StrictMode>,
  );
  await screen.findByRole("button", { name: /enter studio/i });
  const redeems = vi
    .mocked(fetch)
    .mock.calls.filter(([url]) => String(url).includes("/tokens/redeem"));
  expect(redeems).toHaveLength(1);
  expect(localStorage.getItem("cos-studio-token")).toBe(PASS);
  expect(screen.queryByText(/already been used/i)).toBeNull();
});

test("re-opening your own spent link (same pinned studio + pass) is silent and scrubs the hash", async () => {
  localStorage.setItem("cos-studio-token", PASS);
  localStorage.setItem("cos-studio-room", JSON.stringify({ roomId: ROOM_ID, secret: SECRET }));
  mockFetch((url) =>
    url.includes("/tokens/redeem") ? { status: 401 } : { status: 200, body: { valid: true } },
  );
  const replace = vi.spyOn(history, "replaceState");
  render(<LobbyPage />);
  await waitFor(() => expect(replace).toHaveBeenCalled());
  await screen.findByRole("button", { name: /enter studio/i });
  expect(screen.queryByRole("alert")).toBeNull();
  expect(localStorage.getItem("cos-studio-token")).toBe(PASS);
  // the stored pass is still re-verified after the invite settled
  await waitFor(() =>
    expect(
      vi.mocked(fetch).mock.calls.filter(([u]) => !String(u).includes("/tokens/redeem")).length,
    ).toBeGreaterThan(0),
  );
});

test("a spent link still errors when the pass is held but the pinned studio differs", async () => {
  localStorage.setItem("cos-studio-token", PASS);
  localStorage.setItem(
    "cos-studio-room",
    JSON.stringify({ roomId: "C".repeat(22), secret: SECRET }),
  );
  mockFetch((url) =>
    url.includes("/tokens/redeem") ? { status: 401 } : { status: 200, body: { valid: true } },
  );
  render(<LobbyPage />);
  await screen.findByText("This studio invite has already been used. Ask for a new one.");
});

test("a spent link still errors when the room matches but there is no pass", async () => {
  localStorage.setItem("cos-studio-room", JSON.stringify({ roomId: ROOM_ID, secret: SECRET }));
  mockFetch(() => ({ status: 401 }));
  render(<LobbyPage />);
  await screen.findByText("This studio invite has already been used. Ask for a new one.");
});
