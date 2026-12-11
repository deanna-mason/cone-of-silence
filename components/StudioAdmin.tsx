"use client";

import { useState, useSyncExternalStore } from "react";
import { AdminApiError, mintGrant, type Grant } from "@/lib/adminApi";
import { createRoomKeys } from "@/lib/roomLink";
import {
  pinStudioRoom,
  readStudioRoomSnapshot,
  subscribeStudioRoom,
} from "@/lib/studioRoom";
import {
  buildStudioInviteLink,
  readStudioPass,
  storeStudioPass,
  subscribeStudioPass,
} from "@/lib/studioPass";
import GrantsTable from "./GrantsTable";

// Distinguishes this browser's pass rows on /admin (set-up and re-issue alike).
function browserPassLabel(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `this browser · ${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

const btn =
  "kicker border border-ink-faint/30 px-6 py-3 text-ink-soft transition hover:border-brass hover:text-signal disabled:opacity-40";

export default function StudioAdmin({
  secret,
  grants,
  onChanged,
}: {
  secret: string;
  grants: Grant[];
  onChanged: () => void;
}) {
  const room = useSyncExternalStore(
    subscribeStudioRoom,
    readStudioRoomSnapshot,
    () => null,
  );
  const pass = useSyncExternalStore(
    subscribeStudioPass,
    readStudioPass,
    () => null,
  );
  const [label, setLabel] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [minted, setMinted] = useState<{ label: string; link: string } | null>(
    null,
  );
  const [copied, setCopied] = useState(false);

  async function run(fn: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await fn();
      onChanged();
    } catch (err) {
      setError(
        err instanceof AdminApiError
          ? `✕ ${err.message}`
          : "✕ channel unavailable",
      );
    } finally {
      setBusy(false);
    }
  }

  function setup() {
    setConfirming(false);
    void run(async () => {
      const keys = createRoomKeys();
      // Mint first: if the server refuses, the existing pin is left untouched.
      // Only the label and kind go over the wire; the room keys stay local.
      const { token } = await mintGrant(
        secret,
        browserPassLabel(),
        "studio",
      );
      pinStudioRoom(keys);
      storeStudioPass(token);
      setMinted(null); // any earlier invite link points at the replaced room
    });
  }

  // Pinned studio but no pass (e.g. after the move off accounts): mint a pass
  // and keep the existing keys, so nobody has to be re-invited.
  function getPass() {
    void run(async () => {
      const { token } = await mintGrant(secret, browserPassLabel(), "studio");
      storeStudioPass(token);
    });
  }

  function mintInvite() {
    const trimmed = label.trim();
    if (!trimmed || !room) return;
    void run(async () => {
      const { token, grant } = await mintGrant(
        secret,
        trimmed,
        "studio-invite",
      );
      setMinted({
        label: grant.label,
        link: buildStudioInviteLink(token, room, window.location.origin),
      });
      setCopied(false);
      setLabel("");
    });
  }

  const studioGrants = grants.filter(
    (g) => g.kind === "studio-invite" || g.kind === "studio",
  );

  return (
    <section className="hairline mt-8 border bg-inset p-4 sm:p-6">
      <h2 className="kicker text-sienna">Studio</h2>

      {error && (
        <p role="alert" className="kicker mt-3 text-vermilion">
          {error}
        </p>
      )}

      <div className="mt-6 flex flex-wrap items-center gap-3">
        <button
          type="button"
          disabled={busy}
          onClick={() => (room ? setConfirming(true) : setup())}
          className={btn}
        >
          Set up a studio
        </button>
        {room && !pass && (
          <button type="button" disabled={busy} onClick={getPass} className={btn}>
            Get a pass for this browser
          </button>
        )}
        {confirming && (
          <>
            <p className="kicker text-vermilion">
              This replaces the current studio. Everyone will need a new invite.
            </p>
            <button
              type="button"
              disabled={busy}
              onClick={setup}
              className={btn}
            >
              Replace studio
            </button>
            <button
              type="button"
              onClick={() => setConfirming(false)}
              className="kicker px-4 py-2 text-ink-soft transition hover:text-vermilion"
            >
              Cancel
            </button>
          </>
        )}
      </div>

      <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:items-end">
        <div className="grow">
          <label
            htmlFor="studio-invite-label"
            className="kicker block text-ink-soft"
          >
            Studio invite for
          </label>
          <input
            id="studio-invite-label"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") mintInvite();
            }}
            placeholder="alice"
            className="mt-2 w-full border-b-2 border-ink-faint/40 bg-transparent pb-2 font-type text-base text-ink placeholder-ink-faint/40 focus:border-brass focus:outline-none"
          />
        </div>
        <button
          type="button"
          disabled={busy || !room || !label.trim()}
          onClick={mintInvite}
          className={`${btn} w-full sm:w-auto`}
        >
          Mint studio invite
        </button>
      </div>
      {!room && (
        <p className="kicker mt-3 text-ink-soft">
          Set up a studio in this browser first.
        </p>
      )}

      {minted && (
        <div className="hairline mt-4 border border-brass/50 bg-inset p-4">
          <p className="kicker text-sienna">
            Studio invite for “{minted.label}” — visible ONCE. Copy it now; it
            works for one person.
          </p>
          <p className="mt-2 break-all font-type text-sm text-ink">
            {minted.link}
          </p>
          <div className="mt-3 flex gap-3">
            <button
              type="button"
              onClick={() => {
                void navigator.clipboard
                  .writeText(minted.link)
                  .then(() => setCopied(true))
                  .catch(() => setCopied(false));
              }}
              className="kicker border border-ink-faint/30 px-4 py-2 text-ink-soft transition hover:border-brass hover:text-signal"
            >
              {copied ? "✓ Copied" : "Copy Link"}
            </button>
            <button
              type="button"
              onClick={() => setMinted(null)}
              className="kicker px-4 py-2 text-ink-soft transition hover:text-vermilion"
            >
              Dismiss
            </button>
          </div>
          <p className="kicker mt-3 text-ink-soft">
            The link carries the room key. Send it over an end-to-end encrypted
            channel (Signal, iMessage), not email.
          </p>
        </div>
      )}

      <GrantsTable
        secret={secret}
        grants={studioGrants}
        onChanged={onChanged}
        showKind
        empty="No studio invites issued yet."
      />
    </section>
  );
}
