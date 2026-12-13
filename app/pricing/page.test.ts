import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// H-05 (UI/UX audit): /pricing had no VISIBLE h1 — AppShell rendered
// the single h1 ("Plans & Possibilities", sr-only) and the hero
// heading was an h2. The hero heading is now the page's single,
// visible h1 and the page no longer passes a title to AppShell, so
// there is still exactly one h1.
//
// No jsdom in this suite, so — like the auth tests — these pin the
// mechanism in source; the live check verifies the rendered page
// has exactly one h1.
const page = readFileSync(new URL("./page.tsx", import.meta.url), "utf8");

test("H-05: /pricing renders exactly one h1, its visible hero heading", () => {
  assert.equal(
    page.split("<h1").length - 1,
    1,
    "the pricing page must render exactly one h1"
  );
  assert.ok(
    !page.includes('title="Plans & Possibilities"'),
    "the page must not pass a title to AppShell (that would add a second, sr-only h1)"
  );
});

test("H-05: the /pricing hero h1 keeps its copy", () => {
  assert.ok(
    page.includes("Build faster."),
    "the hero must keep its 'Build faster.' copy"
  );
  assert.ok(
    page.includes("Think bigger."),
    "the hero must keep its 'Think bigger.' copy"
  );
});
