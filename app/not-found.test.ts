import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Q3 Pages (branded 404): /projects and every other unmatched route
// used to show the raw unbranded Next.js 404. app/not-found.tsx
// renders a gold + black 404 instead.
//
// No jsdom in this suite, so — like the auth tests — these pin the
// mechanism in source; the live check verifies the rendered page
// (visit /projects and confirm the branded page, not the Next.js
// default).
const notFound = readFileSync(
  new URL("./not-found.tsx", import.meta.url),
  "utf8"
);

test("Q3 Pages: the 404 page carries the ANVIX mark in the gold + black theme", () => {
  assert.ok(
    notFound.includes('src="/logo.png"'),
    "the 404 must show the ANVIX mark"
  );
  assert.ok(
    notFound.includes("ANVIX"),
    "the 404 must name ANVIX"
  );
  assert.ok(
    notFound.includes("bg-gold"),
    "the 404 must use the gold accent"
  );
  assert.ok(
    notFound.includes("bg-background"),
    "the 404 must use the black app background"
  );
});

test("Q3 Pages: the 404 page states the page does not exist and links home", () => {
  assert.ok(
    notFound.includes("doesn&apos;t exist."),
    "the 404 must say plainly that the page does not exist"
  );
  assert.ok(
    notFound.includes('href="/"'),
    "the 404 must link home"
  );
  assert.ok(
    notFound.includes("Back to home"),
    "the home link must be labelled as the way home"
  );
});
