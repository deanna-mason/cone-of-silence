// components/TakeLabelField.tsx — the host's name on recorded takes.
// Local only: stored in this browser, sent peer-to-peer in the take handshake,
// never to the server.
"use client";

import { useId, useState } from "react";
import { readTakeLabel, setTakeLabel } from "@/lib/takeLabel";

export function TakeLabelField({ onSaved }: { onSaved?: () => void }) {
  const id = useId();
  const [value, setValue] = useState(() => readTakeLabel() ?? "");
  const [invalid, setInvalid] = useState(false);

  function save(e: React.FormEvent) {
    e.preventDefault();
    if (setTakeLabel(value)) {
      setInvalid(false);
      onSaved?.();
    } else {
      setInvalid(true);
    }
  }

  return (
    <form onSubmit={save} className="border border-brass/40 px-4 py-3">
      <div className="flex flex-wrap items-center gap-3">
        <label htmlFor={id} className="kicker text-ink-soft">
          Your name on takes
        </label>
        <input
          id={id}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          maxLength={40}
          autoComplete="off"
          aria-invalid={invalid}
          aria-describedby={`${id}-help`}
          className="min-w-0 flex-1 border border-ink-faint/30 bg-transparent px-3 py-2 font-body text-ink"
        />
        <button
          type="submit"
          className="kicker border border-brass px-4 py-2 text-ink transition hover:text-signal"
        >
          Save
        </button>
      </div>
      <p id={`${id}-help`} className="mt-2 font-body text-xs italic text-ink-soft">
        {invalid ? (
          <span role="alert" className="text-vermilion">
            1–20 letters, numbers or _
          </span>
        ) : (
          "Only used to label files you send. Stays in this browser."
        )}
      </p>
    </form>
  );
}
