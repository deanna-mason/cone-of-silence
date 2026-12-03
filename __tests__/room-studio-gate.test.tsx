// Podcast tools belong to the studio room only: a studio pass plus this room
// being the pinned studio. Never in a hosted room.
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { fireEvent } from "@testing-library/dom";
import RoomPage from "@/app/room/page";
import { pinStudioRoom, readStudioRoom } from "@/lib/studioRoom";
import { setTakeLabel } from "@/lib/takeLabel";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
}));

// The clipboard-copy-fail test below needs to reach the "in-room" stage,
// which the real useCallSession hook would drive over an actual WebSocket
// (jsdom has none) — stub it to a steady "connected" state with no peers,
// mirroring the shape hooks/useCallSession.ts's CallState actually returns.
// Harmless to the other tests in this file: neither reaches "in-room" (both
// stop in the green room), so nothing here observes call.status/peers/bus.
vi.mock("@/hooks/useCallSession", () => ({
  useCallSession: () => ({
    status: "connected",
    peers: [],
    dcOpen: false,
    bus: {
      sendAll: () => {},
      sendTo: () => false,
      onMessage: () => () => {},
      xfer: {
        send: () => false,
        bufferedAmount: () => -1,
        onMessage: () => () => {},
        onDrain: () => () => {},
        onChannelState: () => () => {},
      },
    },
    xferKey: null,
    screen: { share: () => {}, stop: () => {} },
  }),
}));

const ID = "A".repeat(22);
const SECRET = "B".repeat(22);
const getUserMedia = vi.fn<() => Promise<MediaStream>>();

class FakeMediaStream extends EventTarget {
  private tracks = [
    { kind: "audio", enabled: true, stop() {} },
    { kind: "video", enabled: true, stop() {} },
  ];
  getAudioTracks() {
    return this.tracks.filter((t) => t.kind === "audio");
  }
  getVideoTracks() {
    return this.tracks.filter((t) => t.kind === "video");
  }
  getTracks() {
    return this.tracks;
  }
}

afterEach(cleanup);

beforeEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
  sessionStorage.clear();
  sessionStorage.setItem("cos-room", JSON.stringify({ roomId: ID, secret: SECRET }));
  window.HTMLMediaElement.prototype.play = () => Promise.resolve();
  getUserMedia.mockReset();
  getUserMedia.mockImplementation(async () => new FakeMediaStream() as unknown as MediaStream);
  Object.defineProperty(navigator, "mediaDevices", {
    configurable: true,
    value: { getUserMedia, enumerateDevices: vi.fn(async () => []) },
  });
});

const OTHER_ID = "C".repeat(22);
const TOKEN = "T".repeat(22);

function seedStudio(roomId = ID) {
  localStorage.setItem("cos-studio-token", TOKEN);
  pinStudioRoom({ roomId, secret: SECRET });
}

test("the studio room with a pass and a take label renders the podcast panel", async () => {
  seedStudio();
  setTakeLabel("host_one");
  render(<RoomPage />);
  fireEvent.click(await screen.findByRole("button", { name: /enter the cone/i }));
  expect(await screen.findByText(/wrong equipment/i)).toBeDefined();
});

test("the studio room with a pass but no label asks for one, then shows the panel", async () => {
  seedStudio();
  render(<RoomPage />);
  fireEvent.click(await screen.findByRole("button", { name: /enter the cone/i }));
  const input = await screen.findByLabelText(/your name on takes/i);
  fireEvent.change(input, { target: { value: "host_one" } });
  fireEvent.click(screen.getByRole("button", { name: /^save$/i }));
  await waitFor(() => expect(screen.queryByLabelText(/your name on takes/i)).toBeNull());
  expect(await screen.findByText(/wrong equipment/i)).toBeDefined();
});

test("a hosted room never shows podcast tools, even holding both tokens", async () => {
  seedStudio(OTHER_ID);
  localStorage.setItem("cos-create-token", "H".repeat(22));
  setTakeLabel("host_one");
  render(<RoomPage />);
  fireEvent.click(await screen.findByRole("button", { name: /enter the cone/i }));
  await screen.findByRole("button", { name: /burn & leave/i });
  expect(screen.queryByText(/wrong equipment/i)).toBeNull();
  expect(screen.queryByLabelText(/your name on takes/i)).toBeNull();
  expect(screen.queryByRole("button", { name: /standing studio/i })).toBeNull();
});

test("the green room has no pin control, even in the studio", async () => {
  seedStudio();
  render(<RoomPage />);
  await screen.findByText(/enter the cone/i);
  expect(screen.queryByRole("button", { name: /standing studio/i })).toBeNull();
  expect(screen.queryByText(/standing studio/i)).toBeNull();
});

test("Burn & Leave shreds the visit, not the studio — the pin survives", async () => {
  seedStudio();
  render(<RoomPage />);

  fireEvent.click(await screen.findByRole("button", { name: /enter the cone/i }));
  fireEvent.click(await screen.findByRole("button", { name: /burn & leave/i }));

  expect(readStudioRoom()).toEqual({ roomId: ID, secret: SECRET });
  expect(sessionStorage.getItem("cos-room")).toBeNull();
});

test("a blocked clipboard in-call shows a visible copy-failed notice, not a silent no-op", async () => {
  const writeText = vi.fn(async () => {
    throw new DOMException("write blocked", "NotAllowedError");
  });
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });

  render(<RoomPage />);
  const enter = await screen.findByRole("button", { name: /enter the cone/i });
  fireEvent.click(enter);

  const copyInvite = await screen.findByRole("button", { name: /copy invite/i });
  expect(screen.queryByRole("alert")).toBeNull();

  fireEvent.click(copyInvite);
  await waitFor(() => expect(writeText).toHaveBeenCalled());

  const alert = await screen.findByRole("alert");
  expect(alert.textContent).toMatch(/copy the invite link manually/i);
});
