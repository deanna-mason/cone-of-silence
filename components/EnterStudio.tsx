"use client";

import { useEffect } from "react";
import { buildRoomHash, type RoomKeys } from "@/lib/roomLink";
import { forgetLastConvened } from "@/lib/studioRoom";

// Primary action for a host holding a studio pass: walk into the standing room.
// Full page load (window.location.assign) — never the client router.
export default function EnterStudio({ room, name }: { room: RoomKeys; name: string | null }) {
  // Delete the timestamp older builds kept of the last studio visit.
  useEffect(() => forgetLastConvened(), []);

  function enter() {
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- full page load is required; the hash router corrupts client nav
    window.location.assign(`/room${buildRoomHash(room)}`);
  }

  return (
    <button
      type="button"
      onClick={enter}
      className="cta-glow group mt-6 flex w-full items-center justify-between gap-3 bg-vermilion px-5 py-4 font-display text-3xl tracking-[0.06em] text-cream transition hover:bg-vermilion-bright"
    >
      <span>
        Enter Studio
        {name && (
          <span className="ml-3 font-type text-[0.7rem] uppercase tracking-[0.18em] opacity-80">
            · {name}
          </span>
        )}
      </span>
      <span aria-hidden className="transition group-hover:translate-x-1">
        ➔
      </span>
    </button>
  );
}
