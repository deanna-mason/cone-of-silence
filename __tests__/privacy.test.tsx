import { afterEach, describe, expect, test, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import PrivacyPage from "@/app/privacy/page";
import RootLayout from "@/app/layout";

// next/font/google only works under the Next compiler.
vi.mock("next/font/google", () => {
  const font = () => ({ variable: "", className: "" });
  return { Bebas_Neue: font, Special_Elite: font, Spectral: font };
});

afterEach(cleanup);

const HEADINGS = [
  "No accounts, no analytics",
  "Encrypted end to end",
  "Nothing recorded on our server",
  "What the server can see",
  "What stays in your browser",
  "Where it runs",
  "Contact",
];

describe("privacy page", () => {
  test("renders every required heading", () => {
    render(<PrivacyPage />);
    for (const name of HEADINGS) {
      expect(screen.getByRole("heading", { name })).toBeTruthy();
    }
  });

  test("contact is the TODO placeholder, never an invented address", () => {
    const { container } = render(<PrivacyPage />);
    expect(container.textContent).toContain("TODO-CONTACT");
    expect(container.textContent).not.toMatch(/\S+@\S+\.\S+/);
  });

  test("footer links to /privacy", () => {
    // RootLayout renders <html>; walk its element tree rather than mounting it.
    const hrefs: string[] = [];
    const walk = (node: unknown): void => {
      if (Array.isArray(node)) return node.forEach(walk);
      if (!node || typeof node !== "object" || !("props" in node)) return;
      const props = (node as { props: { href?: string; children?: unknown } }).props;
      if (props.href) hrefs.push(props.href);
      walk(props.children);
    };
    walk(RootLayout({ children: null }));
    expect(hrefs).toContain("/privacy");
  });
});
