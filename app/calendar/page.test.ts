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

// F-P1-3 (audit, proven live 7 Dec): /calendar showed internal setup
// text to the signed-in user in both unconfigured branches — the
// deployment's sign-in not being set up (!configured) and Google
// calendar not being set up on the deployment (status.configured
// false). Both now say, in plain language, that calendar isn't
// available yet, nothing is wrong on the user's side, and chat still
// works — with no Connect button added (there is nothing to connect
// to until calendar is set up) and no date promised.
test("F-P1-3: /calendar unconfigured branches use honest user-facing copy", () => {
  // JSX wraps the copy across source lines, so match against
  // whitespace-normalised source (same source-reading pin as above).
  const text = page.replace(/\s+/g, " ");
  assert.ok(
    text.includes("Calendar isn&apos;t available yet."),
    "both unconfigured branches must say calendar isn't available yet"
  );
  assert.ok(
    text.includes("Nothing is wrong on your side"),
    "the copy must say nothing is wrong on the user's side"
  );
  assert.ok(
    text.includes("Chat still works in the meantime."),
    "the copy must say what still works (chat) while calendar is unavailable"
  );
  assert.ok(
    text.includes("No Google account is connected, and nothing has been"),
    "the not-configured branch must stay honest that no account is connected and nothing was shared"
  );
  assert.ok(
    text.includes(
      "the option to connect will appear here once calendar is set up"
    ),
    "the copy may say the connect option appears once calendar is set up, without promising a date"
  );
});

test("F-P1-3: /calendar unconfigured branches show no internal setup wording", () => {
  for (const internal of [
    "docs/",
    "OAuth",
    "environment variables",
    "client ID",
    "client secret",
    "token encryption key",
    "Supabase",
    "deployment",
    "The owner needs to set up",
  ]) {
    assert.ok(
      !page.includes(internal),
      `the page must not show internal wording to the user: ${internal}`
    );
  }
});

test("F-P1-3: /calendar adds no Connect button to the unconfigured branches", () => {
  assert.equal(
    page.split("Connect Google Calendar").length - 1,
    1,
    "the only Connect Google Calendar affordance must stay the one in the configured-but-not-connected branch"
  );
});
