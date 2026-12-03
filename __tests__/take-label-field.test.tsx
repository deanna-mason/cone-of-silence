import { afterEach, beforeEach, expect, test } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { TakeLabelField } from "@/components/TakeLabelField";
import { readTakeLabel } from "@/lib/takeLabel";

beforeEach(() => localStorage.clear());
afterEach(cleanup);

test("the field starts with the current label and edits it", () => {
  localStorage.setItem("cos-take-label", "lily");
  render(<TakeLabelField />);
  const input = screen.getByLabelText(/your name on takes/i) as HTMLInputElement;
  expect(input.value).toBe("lily");
  fireEvent.change(input, { target: { value: "lily2" } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  expect(readTakeLabel()).toBe("lily2");
});

test("the field is empty when no label is stored", () => {
  render(<TakeLabelField />);
  expect((screen.getByLabelText(/your name on takes/i) as HTMLInputElement).value).toBe("");
});
