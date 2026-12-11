"use client";

import { useState } from "react";
import {
  AdminApiError,
  patchGrant,
  purgeGrant,
  type Grant,
} from "@/lib/adminApi";

const KIND_LABEL: Record<Grant["kind"], string> = {
  "room-creation": "HOST TOKEN",
  "studio-invite": "STUDIO INVITE",
  studio: "STUDIO PASS",
};

// A studio invite that has been redeemed carries BOTH revokedAt and lastUsedAt.
function isUsedInvite(g: Grant): boolean {
  return (
    g.kind === "studio-invite" && g.revokedAt !== null && g.lastUsedAt !== null
  );
}

export default function GrantsTable({
  secret,
  grants,
  onChanged,
  showKind = false,
  empty,
}: {
  secret: string;
  grants: Grant[];
  onChanged: () => void;
  showKind?: boolean;
  empty: string;
}) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editLabel, setEditLabel] = useState("");
  const [purgingId, setPurgingId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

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

  function handleRelabel(id: string) {
    const label = editLabel.trim();
    if (!label) return;
    void run(async () => {
      await patchGrant(secret, id, { label });
      setEditingId(null);
    });
  }

  return (
    <>
      {error && (
        <p role="alert" className="kicker mt-3 text-vermilion">
          {error}
        </p>
      )}
      <div className="mt-6 overflow-x-auto">
        <table className="w-full text-left font-type text-sm">
          <thead>
            <tr className="kicker text-ink-soft">
              <th className="whitespace-nowrap py-0 pb-2 pr-4 last:pr-0">Label</th>
              <th className="whitespace-nowrap py-0 pb-2 pr-4 last:pr-0">Issued</th>
              <th className="whitespace-nowrap py-0 pb-2 pr-4 last:pr-0">Last Used</th>
              <th className="whitespace-nowrap py-0 pb-2 pr-4 last:pr-0">Status</th>
              <th className="whitespace-nowrap py-0 pb-2 pr-4 last:pr-0">Actions</th>
            </tr>
          </thead>
          <tbody>
            {grants.map((g) => {
              const used = isUsedInvite(g);
              return (
                <tr key={g.id} className="border-t border-ink-faint/20">
                  <td className="py-2 pr-4 text-ink">
                    {editingId === g.id ? (
                      <input
                        autoFocus
                        aria-label="Label"
                        value={editLabel}
                        onChange={(e) => setEditLabel(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") handleRelabel(g.id);
                          if (e.key === "Escape") setEditingId(null);
                        }}
                        className="border-b border-brass bg-transparent font-type text-sm text-ink focus:outline-none"
                      />
                    ) : (
                      g.label
                    )}
                    {showKind && (
                      <span className="kicker block text-ink-soft">
                        {KIND_LABEL[g.kind]}
                      </span>
                    )}
                  </td>
                  <td className="whitespace-nowrap py-2 pr-4 text-ink-soft">
                    {new Date(g.createdAt).toLocaleDateString()}
                  </td>
                  <td
                    className="whitespace-nowrap py-2 pr-4 text-ink-soft"
                    title={
                      g.lastUsedAt
                        ? new Date(g.lastUsedAt).toLocaleString()
                        : undefined
                    }
                  >
                    {g.lastUsedAt
                      ? new Date(g.lastUsedAt).toLocaleDateString()
                      : "never"}
                  </td>
                  <td className="whitespace-nowrap py-2 pr-4">
                    {used ? (
                      <span className="kicker text-ink-soft">USED</span>
                    ) : g.revokedAt ? (
                      <span className="kicker text-vermilion">REVOKED</span>
                    ) : g.kind === "studio-invite" ? (
                      <span className="kicker text-brass">UNUSED</span>
                    ) : (
                      <span className="kicker text-brass">ACTIVE</span>
                    )}
                  </td>
                  <td className="py-2">
                    <span className="flex gap-3 whitespace-nowrap">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          setEditingId(g.id);
                          setEditLabel(g.label);
                        }}
                        className="kicker text-ink-soft transition hover:text-signal"
                      >
                        Relabel
                      </button>
                      {!used && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => {
                            setPurgingId(null);
                            void run(async () => {
                              await patchGrant(secret, g.id, {
                                revoked: !g.revokedAt,
                              });
                            });
                          }}
                          className="kicker text-ink-soft transition hover:text-vermilion"
                        >
                          {g.revokedAt ? "Restore" : "Revoke"}
                        </button>
                      )}
                      {g.revokedAt &&
                        (purgingId === g.id ? (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              void run(async () => {
                                await purgeGrant(secret, g.id);
                                setPurgingId(null);
                              })
                            }
                            className="kicker text-vermilion transition hover:text-vermilion-bright"
                          >
                            Confirm Purge
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => setPurgingId(g.id)}
                            className="kicker text-ink-soft transition hover:text-vermilion"
                          >
                            Purge
                          </button>
                        ))}
                    </span>
                  </td>
                </tr>
              );
            })}
            {grants.length === 0 && (
              <tr>
                <td
                  colSpan={5}
                  className="py-6 text-center font-body italic text-ink-soft"
                >
                  {empty}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </>
  );
}
