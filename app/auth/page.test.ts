import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// P2-14 (deleted=1 never read), P2-16 (sign-up confirms whether an
// email has an account), P2-34 (stale comment references
// public/favicon.png, which does not exist).
//
// No jsdom in this suite, so — like the P0b/P3/P5/P6 tests — these pin
// the mechanism in source; the live check verifies the behaviour
// (delete an account on a throwaway -> /auth shows the plain note;
// sign up with a taken email -> the same message as a fresh sign-up).
const page = readFileSync(new URL("./page.tsx", import.meta.url), "utf8");

test("P2-14: /auth reads ?deleted=1 and shows the plain account-deleted note", () => {
  assert.ok(
    page.includes('get("deleted") === "1"'),
    "the page must read the deleted query param"
  );
  assert.ok(
    page.includes("Your account was deleted."),
    "the page must show the plain note"
  );
  assert.ok(
    page.includes("{accountDeleted && ("),
    "the note must render only when the param is present"
  );
});

test("P2-16: already-registered sign-up takes the same path as a fresh sign-up", () => {
  assert.ok(
    page.includes("isAlreadyRegisteredError(error)"),
    "the sign-up error branch must detect the taken-email error"
  );
  // The already-registered branch and the fresh-sign-up branch must
  // show the same message and end in the same state.
  const registeredAt = page.indexOf("isAlreadyRegisteredError(error)");
  const registeredBlock = page.slice(registeredAt, registeredAt + 400);
  assert.ok(
    registeredBlock.includes("GENERIC_SIGNUP_MESSAGE"),
    "already-registered must show the generic sign-up message"
  );
  assert.ok(
    registeredBlock.includes('setMode("signin")'),
    "already-registered must switch to sign-in like a fresh sign-up"
  );
  assert.ok(
    registeredBlock.includes('setPassword("")'),
    "already-registered must clear the password like a fresh sign-up"
  );
  assert.ok(
    page.includes("if (!data.session) {"),
    "the no-session (fresh sign-up) branch must still exist"
  );
  const freshAt = page.indexOf("if (!data.session) {");
  const freshBlock = page.slice(freshAt, freshAt + 300);
  assert.ok(
    freshBlock.includes("GENERIC_SIGNUP_MESSAGE"),
    "a fresh sign-up must show the same generic message"
  );
});

test("P2-34: no stale reference to public/favicon.png remains", () => {
  assert.ok(
    !page.includes("favicon.png"),
    "the page must not mention favicon.png — the file does not exist"
  );
  assert.ok(
    page.includes('src="/logo.png"'),
    "the logo must still come from /logo.png"
  );
});

test("Q3 Pages: the OR divider renders only when a social button follows it", () => {
  // The Google + Guest buttons the divider used to separate from
  // the email form are deliberately absent (Google provider OFF in
  // Supabase; guest mode removed by the auth wall), so the divider
  // must be gated on a social button existing — false today, so it
  // renders nothing instead of dangling over the sign-in /
  // sign-up switch.
  assert.ok(
    page.includes("const hasSocialSignIn = false"),
    "no social button exists today, so the divider gate must be false"
  );
  assert.ok(
    page.includes("{hasSocialSignIn && ("),
    "the divider must render only when a social button follows it"
  );
  const dividerAt = page.indexOf("{hasSocialSignIn && (");
  const dividerBlock = page.slice(dividerAt, dividerAt + 500);
  assert.ok(
    dividerBlock.includes(">OR<"),
    "the gated block must be the OR divider"
  );
  assert.ok(
    !page.includes("supabase.auth.signInWithOAuth"),
    "no Google sign-in call may be re-added — the provider is still off"
  );
  assert.ok(
    !page.includes("Continue as guest"),
    "no guest button may be re-added — guest mode was removed"
  );
});
