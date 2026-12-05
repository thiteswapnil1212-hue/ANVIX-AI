import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Q3 Pages (calendar placeholder scope): without a Google
// connection the page showed only the "Google Calendar" card and
// its connect button, saying nothing about the missing events
// list, day view and add-event form. It now states plainly that
// nothing else is shown until a Google account is connected, and
// says so while the connection status is still loading. Scoped
// only — no calendar grid is built here.
//
// No jsdom in this suite, so — like the auth tests — these pin the
// mechanism in source; the live check verifies the rendered page
// (signed in, no Google connection: connect button + the honest
// empty state, no events list).
const page = readFileSync(new URL("./page.tsx", import.meta.url), "utf8");

test("Q3 Pages: /calendar is honest about showing nothing without a Google connection", () => {
  assert.ok(
    page.includes("Until a Google account is connected there is nothing"),
    "the page must say nothing else is shown until connected"
  );
  assert.ok(
    page.includes("no events list, no day view and"),
    "the empty state must name what is missing (events list, day view, add-event form)"
  );
});

test("Q3 Pages: /calendar keeps its connect affordance and says so while status loads", () => {
  assert.ok(
    page.includes("Connect Google Calendar"),
    "the page must keep the connect affordance"
  );
  assert.ok(
    page.includes('href="/api/integrations/google/auth"'),
    "the connect affordance must go to the Google auth route"
  );
  assert.ok(
    page.includes("Checking your Google Calendar connection…"),
    "the page must not sit bare while the connection status loads"
  );
});

test("Q3 Pages: /calendar still gates the events UI on a live connection", () => {
  assert.ok(
    page.includes("{status?.connected && ("),
    "the ask / day-view / add-event sections must still render only when connected"
  );
});
