"use client";

import { useSyncExternalStore } from "react";
import { readStudioPass, subscribeStudioPass } from "@/lib/studioPass";
import { readStudioRoomSnapshot, subscribeStudioRoom } from "@/lib/studioRoom";
import StandingOrders from "@/components/StandingOrders";
import NoStandingStudio from "@/components/NoStandingStudio";
import { TakeLabelField } from "@/components/TakeLabelField";

// Both reads are localStorage-backed. Server render never touches storage, so
// each server snapshot is null and React resyncs to the real value right
// after hydration. Both subscriptions are REAL: burning the pass or releasing
// the pinned studio happens from inside child components, and this page owns
// the reads, so without a subscription neither would repaint until a reload.
export default function StudioPage() {
  const pass = useSyncExternalStore(subscribeStudioPass, readStudioPass, () => null);
  const pinned = useSyncExternalStore(subscribeStudioRoom, readStudioRoomSnapshot, () => null);

  // `pass` is null both on the server and for a visitor with no pass, so a
  // separate hydration flag keeps the invite-only notice from flashing at a
  // host who does hold one.
  const hydrated = useSyncExternalStore(
    noopSubscribe,
    () => true,
    () => false,
  );
  if (!hydrated) return null;

  if (!pass) {
    return (
      <section className="hairline mx-auto max-w-lg border bg-inset p-6">
        <p className="kicker text-sienna">Invitation Required</p>
        <h1 className="mt-2 font-display text-4xl tracking-[0.04em] text-ink">
          The studio is invite-only.
        </h1>
        <p className="mt-4 font-body text-ink-soft">
          Ask the studio host for a studio invite link. Opening it on this device is what
          lets you in.
        </p>
      </section>
    );
  }

  return (
    <div className="mx-auto max-w-2xl space-y-8">
      {pinned ? <StandingOrders room={pinned} /> : <NoStandingStudio />}
      <TakeLabelField />
    </div>
  );
}

function noopSubscribe() {
  return () => {};
}
