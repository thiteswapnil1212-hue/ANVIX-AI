import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Q3 Pages (duplicate h1): /pricing had two h1s — AppShell renders
// the page's single h1 ("Plans & Possibilities", sr-only) and the
// hero rendered a second one ("Build faster. Think bigger.").
// The hero heading is now an h2.
//
// No jsdom in this suite, so — like the auth tests — these pin the
// mechanism in source; the live check verifies the rendered page
// has exactly one h1.
const page = readFileSync(new URL("./page.tsx", import.meta.url), "utf8");

test("Q3 Pages: /pricing renders no h1 of its own — AppShell owns the single h1", () => {
  assert.ok(
    !page.includes("<h1"),
    "the pricing page must not render its own h1"
  );
  assert.ok(
    page.includes('title="Plans & Possibilities"'),
    "the page must still pass its title to AppShell, which renders the single h1"
  );
});

test("Q3 Pages: the /pricing hero heading is an h2 with the same copy", () => {
  assert.ok(
    page.includes("<h2"),
    "the hero heading must be an h2"
  );
  assert.ok(
    page.includes("Build faster."),
    "the hero must keep its 'Build faster.' copy"
  );
  assert.ok(
    page.includes("Think bigger."),
    "the hero must keep its 'Think bigger.' copy"
  );
});
