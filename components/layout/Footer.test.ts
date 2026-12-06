import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Q1 P1: the landing had no <footer> — /terms and /privacy were
// reachable only from the auth Sign Up form — and the quiet
// <InstallPrompt /> left an empty padded void at the page bottom.
// No jsdom in this suite, so — like the P0b/P3/P5/P6 tests — these pin
// the mechanism in source; the live check verifies the behaviour
// (landing shows the footer links; the install strip appears only
// when the browser offers installation).
const footer = readFileSync(new URL("./Footer.tsx", import.meta.url), "utf8");
const page = readFileSync(new URL("../../app/page.tsx", import.meta.url), "utf8");

test("Q1 footer: landing footer links /terms and /privacy", () => {
  assert.ok(footer.includes("<footer"), "the component must render a footer");
  assert.ok(
    footer.includes('href="/terms"'),
    "the footer must link the Terms of Service"
  );
  assert.ok(
    footer.includes('href="/privacy"'),
    "the footer must link the Privacy Policy"
  );
  assert.ok(
    page.includes('from "@/components/layout/Footer"'),
    "the landing page must import the footer"
  );
  assert.ok(page.includes("<Footer />"), "the landing page must render it");
});

test("Q1 footer: GitHub link points at the repo named in /terms and /privacy — no invented email", () => {
  assert.ok(
    footer.includes("https://github.com/thiteswapnil1212-hue/ANVIX-AI"),
    "the GitHub link must point at the project's GitHub repository, the contact destination named in app/terms and app/privacy"
  );
  assert.ok(
    !footer.includes("mailto:"),
    "no contact email exists in the codebase, so none may be invented"
  );
});

test("Q1 install strip: the section wrapper renders only when the install prompt can show", () => {
  assert.ok(
    footer.includes("beforeinstallprompt"),
    "the footer must listen for the browser's install offer, the same signal InstallPrompt itself listens for"
  );
  assert.ok(
    footer.includes("{canInstall && ("),
    "the install section wrapper must render only when installation can actually be offered"
  );
  assert.ok(
    footer.includes("<InstallPrompt quiet />"),
    "the strip must still use the quiet InstallPrompt, whose own behaviour is untouched"
  );
  assert.ok(
    footer.includes('aria-label="Install ANVIX"'),
    "the install section must keep its accessible label"
  );
});

test("Q1 install strip: the landing page no longer renders the unconditional install section", () => {
  assert.ok(
    !page.includes("InstallPrompt"),
    "the page must not render InstallPrompt directly any more — the footer owns the gated strip"
  );
  assert.ok(
    !page.includes('aria-label="Install ANVIX"'),
    "the page must not keep the old always-rendered install section wrapper"
  );
});
