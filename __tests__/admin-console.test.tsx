import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import AdminConsole from "@/components/AdminConsole";
import { parseStudioInviteHash, readStudioPass } from "@/lib/studioPass";
import { readStudioRoom, pinStudioRoom } from "@/lib/studioRoom";
import { createRoomKeys } from "@/lib/roomLink";
import type { Grant } from "@/lib/adminApi";

const SECRET = "operator-secret";
const tok = (c: string) => c.repeat(22);

function localDate(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

let grants: Grant[];
let fetchMock: ReturnType<typeof vi.fn>;

function grant(over: Partial<Grant>): Grant {
  return {
    id: "g" + Math.random().toString(36).slice(2),
    label: "x",
    kind: "room-creation",
    createdOn: "2026-01-01",
    revoked: false,
    used: false,
    ...over,
  };
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  sessionStorage.setItem("cos-admin-secret", SECRET);
  grants = [];
  fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    if (method === "POST") {
      const body = JSON.parse(String(init?.body));
      const g = grant({
        label: body.label,
        kind: body.kind ?? "room-creation",
      });
      grants.push(g);
      return new Response(JSON.stringify({ token: tok("T"), grant: g }), {
        status: 201,
      });
    }
    if (method === "PATCH") {
      const id = String(url).split("/").pop();
      const body = JSON.parse(String(init?.body));
      const g = grants.find((x) => x.id === id)!;
      if ("revoked" in body)
        Object.assign(g, { revoked: body.revoked, used: false });
      return new Response(JSON.stringify({ grant: g }), { status: 200 });
    }
    if (method === "DELETE") {
      const id = String(url).split("/").pop();
      grants = grants.filter((x) => x.id !== id);
      return new Response(null, { status: 204 });
    }
    return new Response(JSON.stringify({ grants }), { status: 200 });
  });
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function mintBodies() {
  return fetchMock.mock.calls
    .filter(([, init]) => (init as RequestInit | undefined)?.method === "POST")
    .map(([, init]) => String((init as RequestInit).body));
}

async function studioSection() {
  const heading = await screen.findByRole("heading", { name: "Studio" });
  return within(heading.closest("section")!);
}

describe("AdminConsole sections", () => {
  it("Host tokens lists only room-creation grants and mints a #create= link", async () => {
    grants = [
      grant({ label: "host-alice", kind: "room-creation" }),
      grant({ label: "invite-bob", kind: "studio-invite" }),
      grant({ label: "pass-carol", kind: "studio" }),
    ];
    render(<AdminConsole />);
    const heading = await screen.findByRole("heading", { name: "Host tokens" });
    const host = within(heading.closest("section")!);
    expect(host.getByText("host-alice")).toBeTruthy();
    expect(host.queryByText("invite-bob")).toBeNull();
    expect(host.queryByText("pass-carol")).toBeNull();
    expect(screen.queryByRole("radiogroup")).toBeNull();

    fireEvent.change(host.getByLabelText(/codename/i), {
      target: { value: "dave" },
    });
    fireEvent.click(host.getByRole("button", { name: "Mint" }));
    await waitFor(() => expect(host.getByText(/\/#create=/)).toBeTruthy());
  });

  it("without a pinned studio, offers setup and disables invites", async () => {
    render(<AdminConsole />);
    const studio = await studioSection();
    expect(
      studio.getByRole("button", { name: "Set up a studio" }),
    ).toBeTruthy();
    expect(
      studio.getByText("Set up a studio in this browser first."),
    ).toBeTruthy();
    expect(
      (
        studio.getByRole("button", {
          name: "Mint studio invite",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
  });

  it("Set up a studio pins keys, mints a studio grant, stores the pass", async () => {
    render(<AdminConsole />);
    const studio = await studioSection();
    fireEvent.click(studio.getByRole("button", { name: "Set up a studio" }));
    await waitFor(() => expect(readStudioPass()).toBe(tok("T")));
    expect(readStudioRoom()).not.toBeNull();
    expect(JSON.parse(mintBodies()[0])).toEqual({
      label: `this browser · ${localDate()}`,
      kind: "studio",
    });
  });

  it("offers 'Get a pass for this browser' only when pinned and no pass", async () => {
    const view = render(<AdminConsole />);
    let studio = await studioSection();
    expect(studio.queryByRole("button", { name: "Get a pass for this browser" })).toBeNull();
    cleanup();

    pinStudioRoom(createRoomKeys());
    render(<AdminConsole />);
    studio = await studioSection();
    expect(studio.getByRole("button", { name: "Get a pass for this browser" })).toBeTruthy();
    cleanup();

    localStorage.setItem("cos-studio-token", tok("P"));
    render(<AdminConsole />);
    studio = await studioSection();
    expect(studio.queryByRole("button", { name: "Get a pass for this browser" })).toBeNull();
    void view;
  });

  it("Get a pass mints a dated studio grant, stores it, keeps the pinned keys", async () => {
    const keys = createRoomKeys();
    pinStudioRoom(keys);
    render(<AdminConsole />);
    const studio = await studioSection();
    fireEvent.click(studio.getByRole("button", { name: "Get a pass for this browser" }));
    await waitFor(() => expect(readStudioPass()).toBe(tok("T")));
    expect(readStudioRoom()).toEqual(keys);
    expect(JSON.parse(mintBodies()[0])).toEqual({
      label: `this browser · ${localDate()}`,
      kind: "studio",
    });
    expect(
      await waitFor(() => studio.queryByRole("button", { name: "Get a pass for this browser" })),
    ).toBeNull();
  });

  it("asks for confirmation before replacing a pinned studio", async () => {
    const old = createRoomKeys();
    pinStudioRoom(old);
    render(<AdminConsole />);
    const studio = await studioSection();
    fireEvent.click(studio.getByRole("button", { name: "Set up a studio" }));
    expect(
      studio.getByText(
        "This replaces the current studio. Everyone will need a new invite.",
      ),
    ).toBeTruthy();
    expect(mintBodies()).toHaveLength(0);
    expect(readStudioRoom()).toEqual(old);
    fireEvent.click(studio.getByRole("button", { name: "Replace studio" }));
    await waitFor(() => expect(readStudioPass()).toBe(tok("T")));
    expect(readStudioRoom()!.roomId).not.toBe(old.roomId);
  });

  it("mints a studio invite whose link parses to the pinned keys, keys never sent", async () => {
    const keys = createRoomKeys();
    pinStudioRoom(keys);
    render(<AdminConsole />);
    const studio = await studioSection();
    const btn = studio.getByRole("button", {
      name: "Mint studio invite",
    }) as HTMLButtonElement;
    expect(btn.disabled).toBe(true); // label required
    fireEvent.change(studio.getByLabelText(/invite for/i), {
      target: { value: "erin" },
    });
    expect(btn.disabled).toBe(false);
    fireEvent.click(btn);
    const linkEl = await studio.findByText(/\/#studio=/);
    const hash = linkEl.textContent!.slice(linkEl.textContent!.indexOf("#"));
    expect(parseStudioInviteHash(hash)).toEqual({
      invite: tok("T"),
      room: keys,
    });
    const body = mintBodies()[0];
    expect(JSON.parse(body)).toEqual({ label: "erin", kind: "studio-invite" });
    expect(body).not.toContain(keys.roomId);
    expect(body).not.toContain(keys.secret);
    expect(body).not.toContain(SECRET);
  });

  it("lists invites as unused or used, with revoke, restore and purge", async () => {
    grants = [
      grant({ id: "u", label: "fresh", kind: "studio-invite" }),
      grant({
        id: "d",
        label: "spent",
        kind: "studio-invite",
        revoked: true,
        used: true,
      }),
      grant({
        id: "r",
        label: "pulled",
        kind: "studio-invite",
        revoked: true,
      }),
    ];
    render(<AdminConsole />);
    const studio = await studioSection();
    const row = (l: string) => within(studio.getByText(l).closest("tr")!);
    expect(row("fresh").getByText(/unused/i)).toBeTruthy();
    expect(row("spent").getByText(/^used$/i)).toBeTruthy();
    expect(row("spent").queryByText(/revoked/i)).toBeNull();
    expect(row("pulled").getByText(/^revoked$/i)).toBeTruthy();
    expect(row("pulled").queryByText(/^used$/i)).toBeNull();
    expect(row("spent").queryByRole("button", { name: "Restore" })).toBeNull();

    fireEvent.click(row("fresh").getByRole("button", { name: "Revoke" }));
    await waitFor(() =>
      expect(
        row("fresh").getByRole("button", { name: "Restore" }),
      ).toBeTruthy(),
    );
    fireEvent.click(row("pulled").getByRole("button", { name: "Restore" }));
    await waitFor(() =>
      expect(
        row("pulled").getByRole("button", { name: "Revoke" }),
      ).toBeTruthy(),
    );
    fireEvent.click(row("spent").getByRole("button", { name: "Purge" }));
    fireEvent.click(
      row("spent").getByRole("button", { name: "Confirm Purge" }),
    );
    await waitFor(() => expect(studio.queryByText("spent")).toBeNull());
  });

  it("shows the day each token was made and no last-used column", async () => {
    grants = [
      grant({ id: "h", label: "host-a", createdOn: "2026-12-04" }),
      grant({ id: "i", label: "inv-a", kind: "studio-invite", createdOn: "2026-12-05" }),
    ];
    render(<AdminConsole />);
    await waitFor(() => expect(screen.getByText("host-a")).toBeTruthy());
    expect(screen.queryByText(/last used/i)).toBeNull();
    expect(screen.queryByText(/^never$/i)).toBeNull();
    const host = within(screen.getByText("host-a").closest("tr")!);
    expect(host.getByText("2026-12-04")).toBeTruthy();
    const studio = await studioSection();
    expect(
      within(studio.getByText("inv-a").closest("tr")!).getByText("2026-12-05"),
    ).toBeTruthy();
  });
});
