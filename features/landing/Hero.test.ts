import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Q3 gold-highlight misalignment: live QA saw the gold block land
// offset from its glyphs after scrolling back up (cleared on reload).
// The hero headline's second line was a gold gradient clipped to the
// text (bg-gradient-to-r + bg-clip-text) — a background paint layer
// whose position the browser owns, with no scroll-linked effect in
// code to correct. Per the fix plan's fallback the gradient is
// dropped for solid theme-gold text, which cannot misalign with
// itself. No jsdom in this suite, so — like the P0b/P3/P5/P6/Q1
// tests — these pin the mechanism in source; the live check verifies
// the headline still reads gold on black at every scroll position.
const hero = readFileSync(new URL("./Hero.tsx", import.meta.url), "utf8");
// The fix itself is documented in a block comment naming the removed
// utilities — strip comments so the assertions pin the rendered code,
// not the explanation of what was removed.
const code = hero.replace(/\/\*[\s\S]*?\*\//g, "");

test("Q3 highlight: hero headline uses no background-clipped gradient text", () => {
  assert.ok(
    !code.includes("bg-clip-text"),
    "the hero must not clip a gradient background to the headline text — that paint layer is what landed offset from its glyphs after scrolling back up"
  );
  assert.ok(
    !code.includes("bg-gradient-to-r"),
    "the hero headline must not carry a gradient background layer"
  );
  assert.ok(
    !code.includes("text-transparent"),
    "the headline text must not be transparent with its colour coming from a background layer"
  );
});

test("Q3 highlight: hero headline second line stays solid theme gold", () => {
  assert.ok(
    hero.includes("Make something real."),
    "the headline copy must be unchanged"
  );
  assert.ok(
    hero.includes('className="text-primary"'),
    "the second line must render in solid theme gold (text-primary resolves to --gold #D4AF37)"
  );
});
