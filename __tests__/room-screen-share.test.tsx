// The room page's screen-share wiring, end to end across the UI half: the
// control renders only where getDisplayMedia exists, a click acquires the
// capture and hands it to the session's screen port, and a peer's announced
// screenStream gets its own document tile beside the face tiles. Same
// mock-the-session/stub-the-platform idiom as room-device-lock.test.tsx.
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { fireEvent } from "@testing-library/dom";
import RoomPage from "@/app/room/page";
import type { RemotePeer } from "@/lib/webrtc/session";
import type { PodcastPanelState } from "@/components/PodcastPanel";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
}));

const screenPort = { share: vi.fn(), stop: vi.fn() };
const call = { peers: [] as RemotePeer[] };

vi.mock("@/hooks/useCallSession", () => ({
  useCallSession: () => ({
    status: "connected",
    peers: call.peers,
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
    screen: screenPort,
  }),
}));

const BYTES = { video: 0, audio: 0 };
const ACTIONS = {
  chooseVault: async () => {},
  grantVault: async () => {},
  roll: () => {},
  stop: () => {},
  dismissFault: () => {},
};

const ARMED: PodcastPanelState = { kind: "armed", canSend: false, partnerCodename: null };
const ROLLING: PodcastPanelState = { kind: "rolling", elapsedS: 3, localBytes: 1, partnerBytes: 1, partnerCodename: null };
const take: { panel: PodcastPanelState } = { panel: ARMED };

// Every args object the page handed the take hook — the recording-exclusion
// test reads which video track the tape would record.
const takeArgs: { videoTrack: unknown }[] = [];

vi.mock("@/hooks/usePodcastTake", () => ({
  // These rooms stand in for Chrome on a Mac, where the studio can record.
  detectPodcastSupport: () => true,
  usePodcastTake: (args: { videoTrack: unknown }) => {
    takeArgs.push(args);
    return {
      panel: take.panel,
      faultedThisTake: false,
      partnerCodename: null,
      myCodename: "Nightingale",
      bytes: BYTES,
      lastTakeId: null,
      actions: ACTIONS,
    };
  },
}));

const ID = "A".repeat(22);
const SECRET = "B".repeat(22);
const getUserMedia = vi.fn<() => Promise<MediaStream>>();
const getDisplayMedia = vi.fn<() => Promise<MediaStream>>();

class FakeCamStream extends EventTarget {
  private tracks = [
    { kind: "audio", enabled: true, readyState: "live", stop() {}, getSettings: () => ({ deviceId: "m1" }), addEventListener() {}, removeEventListener() {} },
    { kind: "video", enabled: true, readyState: "live", stop() {}, getSettings: () => ({ deviceId: "c1" }), addEventListener() {}, removeEventListener() {} },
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

class FakeScreenTrack extends EventTarget {
  kind = "video";
  readyState = "live";
  stop = vi.fn();
  settings: Record<string, unknown> = {};
  getSettings() {
    return this.settings;
  }
}

class FakeScreenStream {
  id = "scr-me";
  private track = new FakeScreenTrack();
  audio: FakeScreenTrack | null;
  /** surface: the video's displaySurface ("monitor" = whole screen). */
  constructor(withAudio = false, surface?: string) {
    this.audio = withAudio ? Object.assign(new FakeScreenTrack(), { kind: "audio" }) : null;
    if (surface) this.track.settings = { displaySurface: surface };
  }
  addEventListener() {}
  removeEventListener() {}
  getTracks() {
    return this.audio ? [this.track, this.audio] : [this.track];
  }
  getVideoTracks() {
    return [this.track];
  }
  getAudioTracks() {
    return this.audio ? [this.audio] : [];
  }
  removeTrack(t: FakeScreenTrack) {
    if (t === this.audio) this.audio = null;
  }
}

const remoteScreen = (audioTracks: unknown[] = []) =>
  ({
    id: "scr-p1",
    addEventListener() {},
    removeEventListener() {},
    getVideoTracks: () => [{}],
    getAudioTracks: () => audioTracks,
    getTracks: () => [{}, ...audioTracks],
  }) as unknown as MediaStream;

afterEach(cleanup);

beforeEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
  sessionStorage.clear();
  sessionStorage.setItem("cos-room", JSON.stringify({ roomId: ID, secret: SECRET }));
  window.HTMLMediaElement.prototype.play = () => Promise.resolve();
  call.peers = [];
  take.panel = ARMED;
  takeArgs.length = 0;
  screenPort.share.mockReset();
  screenPort.stop.mockReset();
  getUserMedia.mockReset();
  getUserMedia.mockImplementation(async () => new FakeCamStream() as unknown as MediaStream);
  getDisplayMedia.mockReset();
  getDisplayMedia.mockImplementation(async () => new FakeScreenStream() as unknown as MediaStream);
  Object.defineProperty(navigator, "mediaDevices", {
    configurable: true,
    value: {
      getUserMedia,
      getDisplayMedia,
      enumerateDevices: vi.fn(async () => [
        { deviceId: "m1", kind: "audioinput", label: "Boom" },
        { deviceId: "c1", kind: "videoinput", label: "MacBook" },
      ]),
      addEventListener: () => {},
      removeEventListener: () => {},
    },
  });
});

async function enterRoom() {
  render(<RoomPage />);
  fireEvent.click(await screen.findByRole("button", { name: /enter the cone/i }));
  await screen.findByText(/secure channel/i);
}

test("sharing a screen: click → capture → session handoff → own document tile", async () => {
  await enterRoom();

  fireEvent.click(await screen.findByRole("button", { name: /table your screen/i }));

  await waitFor(() => expect(screenPort.share).toHaveBeenCalledTimes(1));
  expect(getDisplayMedia).toHaveBeenCalledWith(expect.objectContaining({ video: true, systemAudio: "include" }));
  expect(await screen.findByRole("button", { name: /screen on the table/i })).toBeTruthy();
  expect(screen.getByText("Your Screen")).toBeTruthy();
});

// The browser decides whether sound comes along (the picker's checkbox, or
// no support at all — Safari/Firefox, macOS whole-screen). When it didn't,
// the sharer is told why the room can't hear it, quietly.
test("a share that came back without audio tells the sharer why nobody hears it", async () => {
  await enterRoom();
  fireEvent.click(await screen.findByRole("button", { name: /table your screen/i }));
  await waitFor(() => expect(screenPort.share).toHaveBeenCalled());

  const note = await screen.findByText(/no audio shared/i);
  expect(note.textContent).toMatch(/share tab audio/i);

  fireEvent.click(screen.getByRole("button", { name: /screen on the table/i }));
  await waitFor(() => expect(screen.queryByText(/no audio shared/i)).toBeNull());
});

test("a share WITH audio shows no note, and the sharer's own preview stays muted", async () => {
  getDisplayMedia.mockImplementation(async () => new FakeScreenStream(true) as unknown as MediaStream);
  await enterRoom();
  fireEvent.click(await screen.findByRole("button", { name: /table your screen/i }));
  await waitFor(() => expect(screenPort.share).toHaveBeenCalled());
  await screen.findByText("Your Screen");

  expect(screen.queryByText(/no audio shared/i)).toBeNull();
  const preview = screen.getByText("Your Screen").closest("figure")!.querySelector("video")!;
  expect(preview.muted).toBe(true);
  expect(screen.queryByRole("button", { name: /mute your screen/i })).toBeNull();
});

test("a whole-screen capture whose system audio could loop the call back tells the sharer it was dropped", async () => {
  getDisplayMedia.mockImplementation(async () => new FakeScreenStream(true, "monitor") as unknown as MediaStream);
  await enterRoom();
  fireEvent.click(await screen.findByRole("button", { name: /table your screen/i }));
  await waitFor(() => expect(screenPort.share).toHaveBeenCalled());

  const note = await screen.findByText(/screen audio not shared/i);
  expect(note.textContent).toMatch(/echo/i);
  expect(screen.queryByText(/no audio shared/i)).toBeNull(); // one explanation, not two
});

// Digital isolation keeps screen audio off the tape, but the tape mic has
// echo cancellation OFF — speakers playing a shared video bleed straight in.
const HEADPHONES = /use headphones so it doesn.t bleed into the tape/i;

test("rolling while your own share has audio shows the headphones note", async () => {
  take.panel = ROLLING;
  getDisplayMedia.mockImplementation(async () => new FakeScreenStream(true) as unknown as MediaStream);
  await enterRoom();
  expect(screen.queryByText(HEADPHONES)).toBeNull(); // nothing playing yet

  fireEvent.click(await screen.findByRole("button", { name: /table your screen/i }));

  expect(await screen.findByText(HEADPHONES)).toBeTruthy();
});

test("rolling while a peer's screen is announced audible shows the headphones note", async () => {
  take.panel = ROLLING;
  call.peers = [
    {
      peerId: "p1",
      stream: null,
      screenStream: remoteScreen([{ kind: "audio" }]),
      screenAudio: true,
      connectionState: "connected",
    },
  ];
  await enterRoom();

  expect(screen.getByText(HEADPHONES)).toBeTruthy();
});

test("no headphones note when nothing audible plays, or when no take is rolling", async () => {
  take.panel = ROLLING;
  call.peers = [
    {
      peerId: "p1",
      stream: null,
      // the phantom case: a parked audio track on a SILENT re-share
      screenStream: remoteScreen([{ kind: "audio" }]),
      screenAudio: false,
      connectionState: "connected",
    },
  ];
  await enterRoom();
  expect(screen.queryByText(HEADPHONES)).toBeNull();
  cleanup();

  take.panel = ARMED;
  call.peers = [
    { peerId: "p1", stream: null, screenStream: remoteScreen([{ kind: "audio" }]), screenAudio: true, connectionState: "connected" },
  ];
  await enterRoom();
  expect(screen.queryByText(HEADPHONES)).toBeNull();
});

test("a peer's silent re-share renders a muted screen tile with no Mute control", async () => {
  call.peers = [
    {
      peerId: "p1",
      stream: null,
      screenStream: remoteScreen([{ kind: "audio" }]), // parked track still on the stream
      screenAudio: false,
      connectionState: "connected",
    },
  ];
  await enterRoom();

  const video = screen.getByText("Agent 2's Screen").closest("figure")!.querySelector("video")!;
  expect(video.muted).toBe(true);
  expect(screen.queryByRole("button", { name: /mute agent 2's screen/i })).toBeNull();
});

// Live only: the tape records the camera + its own mic capture, never the
// screen. Sharing (with audio) must not change what the take hook is given.
test("sharing a screen with audio never changes what the tape records", async () => {
  getDisplayMedia.mockImplementation(async () => new FakeScreenStream(true) as unknown as MediaStream);
  await enterRoom();
  const cameraTrack = takeArgs.at(-1)!.videoTrack;
  expect((cameraTrack as { kind: string }).kind).toBe("video");

  fireEvent.click(await screen.findByRole("button", { name: /table your screen/i }));
  await waitFor(() => expect(screenPort.share).toHaveBeenCalled());
  await screen.findByText("Your Screen");

  expect(takeArgs.at(-1)!.videoTrack).toBe(cameraTrack);
  expect(Object.keys(takeArgs.at(-1)!)).not.toContain("screenStream");
});

test("clearing the table stops the capture and the tile", async () => {
  await enterRoom();
  fireEvent.click(await screen.findByRole("button", { name: /table your screen/i }));
  await waitFor(() => expect(screenPort.share).toHaveBeenCalled());

  fireEvent.click(screen.getByRole("button", { name: /screen on the table/i }));

  await waitFor(() => expect(screenPort.stop).toHaveBeenCalled());
  expect(screen.queryByText("Your Screen")).toBeNull();
  expect(screen.getByRole("button", { name: /table your screen/i })).toBeTruthy();
});

test("no getDisplayMedia → no share control (mobile browsers)", async () => {
  Object.defineProperty(navigator, "mediaDevices", {
    configurable: true,
    value: {
      getUserMedia,
      enumerateDevices: vi.fn(async () => []),
      addEventListener: () => {},
      removeEventListener: () => {},
    },
  });
  await enterRoom();

  expect(screen.queryByRole("button", { name: /table your screen/i })).toBeNull();
});

test("a peer's announced screen gets its own tile, labeled off the agent", async () => {
  call.peers = [
    { peerId: "p1", stream: null, screenStream: remoteScreen(), connectionState: "connected" },
  ];
  await enterRoom();

  expect(screen.getByText("Agent 2's Screen")).toBeTruthy();
});

// 8/11 live-test finding: equal tiles made shared text unreadable. A tabled
// screen is the thing being discussed — it takes the dominant area and the
// faces drop to a strip.
test("a tabled screen dominates the layout — faces drop to a strip", async () => {
  call.peers = [
    { peerId: "p1", stream: null, screenStream: remoteScreen(), connectionState: "connected" },
  ];
  await enterRoom();

  const screenArea = screen.getByText("Agent 2's Screen").closest("figure")!.parentElement!;
  expect(screenArea.className).toContain("flex-1"); // the screen gets the room
  const faceStrip = screen.getByText("You").closest("figure")!.parentElement!;
  expect(faceStrip.className).toContain("grid-flow-col"); // faces ride the strip
  expect(faceStrip.className).not.toContain("flex-1");
});

// 8/11 second round: on desktop the strip UNDER the screen still stole ~9rem
// of height from a text-heavy share. At sm+ the faces ride a side column so
// the screen area keeps the full height of the view.
test("on desktop widths the faces ride a side column beside the screen", async () => {
  call.peers = [
    { peerId: "p1", stream: null, screenStream: remoteScreen(), connectionState: "connected" },
  ];
  await enterRoom();

  const screenArea = screen.getByText("Agent 2's Screen").closest("figure")!.parentElement!;
  expect(screenArea.parentElement!.className).toContain("sm:flex-row");
  const faceStrip = screen.getByText("You").closest("figure")!.parentElement!;
  expect(faceStrip.className).toContain("sm:grid-flow-row");
});

// The fullscreen overlay carries every face — self and peers — so going full
// screen never means losing sight of the room (8/11 third round).
test("fullscreening a shared screen surfaces face thumbs for the whole room", async () => {
  call.peers = [
    { peerId: "p1", stream: null, screenStream: remoteScreen(), connectionState: "connected" },
  ];
  await enterRoom();
  const figure = screen.getByText("Agent 2's Screen").closest("figure")!;

  Object.defineProperty(document, "fullscreenElement", { configurable: true, get: () => figure });
  fireEvent(document, new Event("fullscreenchange"));

  expect(screen.getAllByText("You")).toHaveLength(2); // face strip + overlay thumb
  expect(screen.getAllByText("Agent 2")).toHaveLength(2);
  Object.defineProperty(document, "fullscreenElement", { configurable: true, get: () => null });
});

test("with nothing on the table, faces keep the full grid", async () => {
  call.peers = [{ peerId: "p1", stream: null, connectionState: "connected" }];
  await enterRoom();

  const faceGrid = screen.getByText("You").closest("figure")!.parentElement!;
  // The grid fills its size container (components/EpisodeStage.tsx), and
  // THAT container takes the room's remaining height.
  expect(faceGrid.className).toContain("gap-3");
  expect(faceGrid.parentElement!.className).toContain("flex-1");
  expect(screen.queryByTestId("episode-stage")).toBeNull(); // not rolling → not staged
});

// 12/17 phone sighting: on a phone the room's chrome (banners, the wrapped
// buttons) ate the fixed-height column and the faces got ~0px. On phones the
// video now has a floor (it takes most of the screen and the controls scroll
// below); sm+ keeps the old fill-what's-left behaviour.
test("on phones the faces keep a floor of the screen instead of what's left", async () => {
  call.peers = [];
  await enterRoom();
  const faceGrid = screen.getByText("You").closest("figure")!.parentElement!;
  const area = faceGrid.parentElement!.className.split(/\s+/);
  expect(area).toContain("flex-[1_0_60svh]");
  expect(area).toContain("sm:flex-1");
});

test("alone on a phone, the empty seat steps aside so your face gets the area", async () => {
  call.peers = [];
  await enterRoom();
  const faceGrid = screen.getByText("You").closest("figure")!.parentElement!;
  expect(faceGrid.className).toContain("grid-rows-[minmax(0,1fr)]");
  expect(faceGrid.className).not.toContain("grid-rows-[repeat(2");
  const seat = screen.getByText(/copy invite to fill this seat/i).closest("figure")!.parentElement!;
  expect(seat.className.split(/\s+/)).toEqual(expect.arrayContaining(["hidden", "sm:contents"]));
});

// 2026-10-29: while a two-person take rolls, the faces become the final
// cut's frame — side by side, you LEFT and partner RIGHT (darkroom D14).
test("rolling with one partner stages the faces as the episode frame, you on the left", async () => {
  take.panel = ROLLING;
  call.peers = [{ peerId: "p1", stream: null, connectionState: "connected" }];
  await enterRoom();

  const stage = screen.getByTestId("episode-stage");
  const figures = stage.querySelectorAll(":scope > figure");
  expect(figures).toHaveLength(2);
  expect(figures[0].textContent).toContain("You");
  expect(figures[1].textContent).toContain("Agent 2");
});

test("rolling in a fuller room keeps per-tile framing (the darkroom composites pairs)", async () => {
  take.panel = ROLLING;
  call.peers = [
    { peerId: "p1", stream: null, connectionState: "connected" },
    { peerId: "p2", stream: null, connectionState: "connected" },
  ];
  await enterRoom();
  expect(screen.queryByTestId("episode-stage")).toBeNull();
});

test("rolling while a screen is on the table keeps the screen layout", async () => {
  take.panel = ROLLING;
  call.peers = [
    { peerId: "p1", stream: null, screenStream: remoteScreen(), connectionState: "connected" },
  ];
  await enterRoom();
  expect(screen.queryByTestId("episode-stage")).toBeNull();
});
