"use client";

import { useCallback, useEffect, useState } from "react";
import {
  AdminApiError,
  buildCreateInviteLink,
  listGrants,
  mintGrant,
  type Grant,
} from "@/lib/adminApi";
import GrantsTable from "./GrantsTable";
import StudioAdmin from "./StudioAdmin";

const SECRET_KEY = "cos-admin-secret"; // sessionStorage: dies with the tab

function readStashedSecret(): string {
  try {
    return sessionStorage.getItem(SECRET_KEY) ?? "";
  } catch {
    return "";
  }
}

export default function AdminConsole() {
  const [secret, setSecret] = useState<string | null>(null); // null = locked
  const [pasted, setPasted] = useState("");
  const [grants, setGrants] = useState<Grant[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [mintLabel, setMintLabel] = useState("");
  const [minted, setMinted] = useState<{ label: string; link: string } | null>(
    null,
  );
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async (activeSecret: string) => {
    setError(null);
    try {
      setGrants(await listGrants(activeSecret));
      setSecret(activeSecret);
      try {
        sessionStorage.setItem(SECRET_KEY, activeSecret);
      } catch {
        // session persistence is best-effort
      }
    } catch (err) {
      setSecret(null);
      if (err instanceof AdminApiError && err.status === 401) {
        // A stashed secret that's no longer valid would otherwise keep
        // auto-unlocking (and burning lockout attempts) on every reload.
        try {
          sessionStorage.removeItem(SECRET_KEY);
        } catch {
          // ignore
        }
      }
      setError(
        err instanceof AdminApiError && err.status === 401
          ? "✕ Access denied."
          : err instanceof AdminApiError && err.status === 429
            ? "✕ Too many attempts — wait a minute."
            : "✕ channel unavailable",
      );
    }
  }, []);

  useEffect(() => {
    const stashed = readStashedSecret();
    // eslint-disable-next-line react-hooks/set-state-in-effect -- auto-unlock must revalidate the stashed secret against the server on mount (see comment in refresh() above: an invalid stashed secret would otherwise keep auto-unlocking, and burning lockout attempts, on every reload); refresh is an async network call, not a render-derivable value.
    if (stashed) void refresh(stashed);
  }, [refresh]);

  async function reload() {
    try {
      setGrants(await listGrants(secret!));
    } catch (err) {
      setError(
        err instanceof AdminApiError
          ? `✕ ${err.message}`
          : "✕ channel unavailable",
      );
    }
  }

  async function handleMint() {
    if (busy) return;
    const label = mintLabel.trim();
    if (!label) return;
    setBusy(true);
    setError(null);
    try {
      const { token, grant } = await mintGrant(secret!, label, "room-creation");
      setMinted({
        label: grant.label,
        link: buildCreateInviteLink(token, window.location.origin),
      });
      setCopied(false);
      setMintLabel("");
      await reload();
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

  if (secret === null) {
    return (
      <section className="hairline mx-auto max-w-lg border bg-inset p-4 sm:p-6">
        <p className="kicker text-sienna">Restricted — Operator Access</p>
        <h1 className="mt-2 font-display text-3xl tracking-[0.04em] text-ink sm:text-4xl">
          Credential Desk
        </h1>
        <label
          htmlFor="admin-secret"
          className="kicker mt-6 block text-ink-soft"
        >
          Paste operator secret
        </label>
        <input
          id="admin-secret"
          type="password"
          value={pasted}
          onChange={(e) => setPasted(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && pasted) void refresh(pasted);
          }}
          className="mt-2 w-full border-b-2 border-ink-faint/40 bg-transparent pb-2 font-type text-base tracking-wide text-ink focus:border-brass focus:outline-none"
        />
        {error && (
          <p role="alert" className="kicker mt-3 text-vermilion">
            {error}
          </p>
        )}
        <button
          type="button"
          onClick={() => pasted && void refresh(pasted)}
          className="kicker mt-6 w-full border border-ink-faint/30 py-3 text-ink-soft transition hover:border-brass hover:text-signal"
        >
          Unlock
        </button>
      </section>
    );
  }

  const hostGrants = grants.filter((g) => g.kind === "room-creation");

  return (
    <>
      <section className="hairline border bg-inset p-4 sm:p-6">
        <div className="flex items-center justify-between">
          <h2 className="kicker text-sienna">Host tokens</h2>
          <button
            type="button"
            onClick={() => {
              try {
                sessionStorage.removeItem(SECRET_KEY);
              } catch {
                // ignore
              }
              setSecret(null);
              setPasted("");
              setMinted(null);
            }}
            className="kicker text-ink-soft transition hover:text-vermilion"
          >
            Lock Desk
          </button>
        </div>

        {error && (
          <p role="alert" className="kicker mt-3 text-vermilion">
            {error}
          </p>
        )}

        {/* Mint */}
        <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:items-end">
          <div className="grow">
            <label htmlFor="mint-label" className="kicker block text-ink-soft">
              Issue new credential — codename
            </label>
            <input
              id="mint-label"
              value={mintLabel}
              onChange={(e) => setMintLabel(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") handleMint();
              }}
              placeholder="alice"
              className="mt-2 w-full border-b-2 border-ink-faint/40 bg-transparent pb-2 font-type text-base text-ink placeholder-ink-faint/40 focus:border-brass focus:outline-none"
            />
          </div>
          <button
            type="button"
            disabled={busy || !mintLabel.trim()}
            onClick={handleMint}
            className="kicker w-full border border-ink-faint/30 px-6 py-3 text-ink-soft transition hover:border-brass hover:text-signal disabled:opacity-40 sm:w-auto"
          >
            Mint
          </button>
        </div>

        {/* Show-once reveal */}
        {minted && (
          <div className="hairline mt-4 border border-brass/50 bg-inset p-4">
            <p className="kicker text-sienna">
              Invitation for “{minted.label}” — visible ONCE. Copy it now; only
              the codename survives.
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
              Send over an end-to-end encrypted channel (Signal, iMessage) — not
              email.
            </p>
          </div>
        )}

        <GrantsTable
          secret={secret}
          grants={hostGrants}
          onChanged={() => void reload()}
          empty="No credentials issued yet."
        />
      </section>
      <StudioAdmin
        secret={secret}
        grants={grants}
        onChanged={() => void reload()}
      />
    </>
  );
}
