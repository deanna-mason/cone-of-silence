// Studio Home — the dormant half of "Standing Orders". Renders in the same
// slot as components/StandingOrders.tsx when this browser holds a studio pass
// but has no pinned studio room.
//
// A studio room is pinned only by redeeming a studio invite, and a pass with
// no room means the pin was released or never made on this browser. There is
// nothing to do from this page, so the card says what is missing and where it
// comes from: a new studio invite.

export default function NoStandingStudio() {
  return (
    <section className="hairline border border-dashed bg-inset p-6">
      <div className="flex items-center justify-between">
        <p className="kicker text-ink-soft">Standing Orders</p>
        <p className="kicker text-ink-faint">No Post</p>
      </div>

      <h2 className="mt-2 font-display text-4xl tracking-[0.04em] text-ink-soft">
        No Standing Studio
      </h2>

      <p className="mt-4 font-body text-ink-soft">
        Your studio pass is here, but this browser has no studio room. Ask for a new studio invite.
      </p>
    </section>
  );
}
