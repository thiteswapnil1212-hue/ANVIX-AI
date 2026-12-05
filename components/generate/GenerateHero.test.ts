import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Q3 Pages (duplicate h1): /generate had two h1s — AppShell renders
// the page's single h1 ("Generate", sr-only) and GenerateHero
// rendered a second one ("Turn your idea into a working app.").
// The hero heading is now an h2.
//
// No jsdom in this suite, so — like the auth tests — these pin the
// mechanism in source; the live check verifies the rendered page
// has exactly one h1.
const hero = readFileSync(
  new URL("./GenerateHero.tsx", import.meta.url),
  "utf8"
);

test("Q3 Pages: GenerateHero renders no h1 — AppShell owns the single h1", () => {
  assert.ok(
    !hero.includes("<h1"),
    "the generate hero must not render its own h1"
  );
});

test("Q3 Pages: the /generate hero heading is an h2 with the same id and copy", () => {
  assert.ok(
    hero.includes('<h2'),
    "the hero heading must be an h2"
  );
  assert.ok(
    hero.includes('id="generate-hero-title"'),
    "the hero heading must keep its id"
  );
  assert.ok(
    hero.includes("Turn your idea into"),
    "the hero must keep its copy"
  );
  assert.ok(
    hero.includes("a working app."),
    "the hero must keep its copy"
  );
});
