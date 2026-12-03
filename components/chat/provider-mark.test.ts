import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// F2 — Model Guide duplicate logos (2026-12-03): Google's mark is a
// four-colour "G" and Groq's was a plain orange text "G" — at 24px both
// read as "G". Groq is now an orange lightning bolt, deliberately NOT a
// letter, so the two marks cannot be confused.
//
// No jsdom in this suite, so — like the P0b/P3/P5/P6 tests — these pin
// the mechanism in source; the live check verifies the behaviour (the
// Model Guide shows a bolt for Groq models and a four-colour G for
// Google models at 24px).
const providerMark = readFileSync(
  new URL("./ProviderMark.tsx", import.meta.url),
  "utf8"
);

function functionBody(source: string, name: string): string {
  const start = source.indexOf(`function ${name}()`);
  assert.ok(start !== -1, `${name} must exist`);
  const end = source.indexOf("\nfunction ", start + 1);
  return end === -1 ? source.slice(start) : source.slice(start, end);
}

const groqMark = functionBody(providerMark, "GroqMark");
const googleMark = functionBody(providerMark, "GoogleMark");

test("F2: the Groq mark contains no bare G text element", () => {
  assert.ok(
    !groqMark.includes("<text"),
    "GroqMark must not render a <text> element — the old monogram G is gone"
  );
  assert.ok(
    !groqMark.includes(">G<") && !groqMark.includes('>G\n'),
    "GroqMark must not contain a bare G glyph"
  );
});

test("F2: the Groq mark is an orange bolt in Groq orange", () => {
  assert.ok(
    groqMark.includes("<path"),
    "GroqMark must be a drawn path (the bolt), not text"
  );
  assert.ok(
    groqMark.includes('#F55036'),
    "the bolt must stay in Groq orange #F55036"
  );
  assert.ok(
    groqMark.includes('d="M13 2.5 L4.5 13.5 H10 L9 21.5 L19.5 10.5 H14 Z"'),
    "the bolt path must be the lightning-bolt shape"
  );
});

test("F2: the Groq mark differs from Google's mark", () => {
  assert.notEqual(
    groqMark,
    googleMark,
    "Groq and Google must not share a mark body"
  );
  // Google keeps its four-colour G; Groq carries none of those colours.
  for (const colour of ["#4285F4", "#EA4335", "#FBBC05", "#34A853"]) {
    assert.ok(
      googleMark.includes(colour),
      `GoogleMark must keep its four-colour G (${colour})`
    );
    assert.ok(
      !groqMark.includes(colour),
      `GroqMark must not use Google's colour ${colour}`
    );
  }
  assert.ok(
    googleMark.includes("<path"),
    "GoogleMark must still be drawn paths (arcs + bar)"
  );
});

test("F2: provider routing still sends groq to GroqMark and google to GoogleMark", () => {
  assert.ok(
    providerMark.includes('normalized.includes("groq")'),
    "the groq branch must still exist"
  );
  assert.ok(
    providerMark.includes("<GroqMark />"),
    "the groq branch must still render GroqMark"
  );
  assert.ok(
    providerMark.includes("<GoogleMark />"),
    "the google/gemini branch must still render GoogleMark"
  );
});
