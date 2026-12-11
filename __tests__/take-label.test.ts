import { beforeEach, describe, expect, it, vi } from "vitest";
import { readTakeLabel, setTakeLabel, subscribeTakeLabel } from "@/lib/takeLabel";

beforeEach(() => localStorage.clear());

describe("take label", () => {
  it("rejects blank, too long and bad characters", () => {
    expect(setTakeLabel("  ")).toBe(false);
    expect(setTakeLabel("a".repeat(21))).toBe(false);
    expect(setTakeLabel("li ly")).toBe(false);
    expect(readTakeLabel()).toBeNull();
    expect(localStorage.getItem("cos-take-label")).toBeNull();
  });
  it("stores the trimmed value and notifies", () => {
    const cb = vi.fn();
    const unsub = subscribeTakeLabel(cb);
    expect(setTakeLabel(" Guest ")).toBe(true);
    unsub();
    expect(readTakeLabel()).toBe("Guest");
    expect(cb).toHaveBeenCalled();
  });
  it("ignores an invalid stored value", () => {
    localStorage.setItem("cos-take-label", "bad name!");
    expect(readTakeLabel()).toBeNull();
  });
});
