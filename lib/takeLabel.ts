// lib/takeLabel.ts
// The host's short label for recorded takes. Local only — never sent to the server.

const STORAGE_KEY = "cos-take-label";
const LABEL_RE = /^[a-z0-9_]{1,20}$/i;

const subscribers = new Set<() => void>();

export function subscribeTakeLabel(cb: () => void): () => void {
  subscribers.add(cb);
  return () => {
    subscribers.delete(cb);
  };
}

export function readTakeLabel(): string | null {
  try {
    const v = localStorage.getItem(STORAGE_KEY);
    return v && LABEL_RE.test(v) ? v : null;
  } catch {
    return null;
  }
}

/** Returns false (storing nothing) unless the trimmed name is 1-20 of [a-z0-9_]. */
export function setTakeLabel(name: string): boolean {
  const trimmed = name.trim();
  if (!LABEL_RE.test(trimmed)) return false;
  try {
    localStorage.setItem(STORAGE_KEY, trimmed);
  } catch {
    // storage unavailable — label just won't persist
  }
  subscribers.forEach((cb) => cb());
  return true;
}
