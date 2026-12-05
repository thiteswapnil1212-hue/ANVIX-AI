import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// P2-18 (BYOK "use own key" flag + compare key survive sign-out and
// leak across accounts on a shared browser) and P2-19 (getSession()
// has no timeout — P6's own stated follow-up).
//
// No jsdom in this suite, so — like the P0b/P3/P5/P6 tests — these pin
// the mechanism in source; the live check verifies the behaviour
// (sign out on a shared browser -> the next sign-in starts with no
// BYOK toggle and no compare key; throttle the auth endpoint -> the
// gate resolves within ~10 s).
const provider = readFileSync(
  new URL("./AuthProvider.tsx", import.meta.url),
  "utf8"
);
const compareClient = readFileSync(
  new URL("../../lib/compare-client.ts", import.meta.url),
  "utf8"
);

test("P2-18: signOut clears both per-account local flags", () => {
  const signOutAt = provider.indexOf("const signOut = useCallback");
  assert.ok(signOutAt !== -1, "signOut must exist");
  const signOutBody = provider.slice(signOutAt);
  assert.ok(
    signOutBody.includes("window.localStorage.removeItem(USE_OWN_KEY_STORAGE_KEY)"),
    "signOut must clear the BYOK use-own-key flag"
  );
  assert.ok(
    signOutBody.includes("clearStoredOpenRouterKey()"),
    "signOut must clear the stored compare key"
  );
  // Per-user personalisation (leak fix): sign-out must also clear
  // the inferred-labels cache + signal store and unbind both, in
  // the same success-only block — otherwise the next user of a
  // shared browser inherits the previous user's suggestions and
  // assistant ranking.
  assert.ok(
    signOutBody.includes("clearCachedInferredLabels()"),
    "signOut must clear the cached inferred labels"
  );
  assert.ok(
    signOutBody.includes("clearSignalStore()"),
    "signOut must clear the signal store"
  );
  assert.ok(
    signOutBody.includes("setPersonalisationUserId(null)"),
    "signOut must unbind the inferred-labels cache"
  );
  assert.ok(
    signOutBody.includes("setSignalStoreUserId(null)"),
    "signOut must unbind the signal store"
  );
  // The clears must run only on a successful sign-out: a failed
  // sign-out keeps the session, so the flags must stay too.
  const clearAt = signOutBody.indexOf("clearStoredOpenRouterKey()");
  const failureReturn = signOutBody.indexOf("if (error) return false;");
  assert.ok(
    failureReturn !== -1 && failureReturn < clearAt,
    "the flags must be cleared after the sign-out success check, not before it"
  );
  // The personalisation clears run after the compare-key clear,
  // still inside the success-only block — and the unbinds run
  // after the clears, so the clears still address the bound
  // user's keys.
  const labelsClearAt = signOutBody.indexOf("clearCachedInferredLabels()");
  const unbindAt = signOutBody.indexOf("setPersonalisationUserId(null)");
  assert.ok(
    clearAt !== -1 && clearAt < labelsClearAt && labelsClearAt < unbindAt,
    "the personalisation clears must run after the compare-key clear and before the unbinds"
  );
  assert.ok(
    provider.includes(
      'import { USE_OWN_KEY_STORAGE_KEY } from "@/lib/byok/client"'
    ),
    "the BYOK flag key must come from its single source of truth"
  );
  assert.ok(
    provider.includes(
      'import { clearStoredOpenRouterKey } from "@/lib/compare-client"'
    ),
    "the compare-key clear must come from compare-client"
  );
});

test("P2-18: clearStoredOpenRouterKey removes the compare key", () => {
  assert.ok(
    compareClient.includes("export function clearStoredOpenRouterKey()"),
    "compare-client must export the clear helper"
  );
  const helperAt = compareClient.indexOf("export function clearStoredOpenRouterKey()");
  const helperBody = compareClient.slice(helperAt, helperAt + 300);
  assert.ok(
    helperBody.includes("window.localStorage.removeItem(OPENROUTER_KEY_STORAGE)"),
    "the helper must remove the stored compare key"
  );
});

test("P2-19: the initial getSession is bounded by a 10 s timeout", () => {
  assert.ok(
    provider.includes("const GET_SESSION_TIMEOUT_MS = 10_000;"),
    "the session check must be bounded at 10 s"
  );
  assert.ok(
    provider.includes("withTimeout("),
    "getSession must be raced against the timeout"
  );
  assert.ok(
    provider.includes(
      "withTimeout(\n      supabase.auth.getSession(),\n      GET_SESSION_TIMEOUT_MS,"
    ),
    "withTimeout must wrap the getSession call with the bound"
  );
  assert.ok(
    provider.includes(
      'import { withTimeout } from "@/lib/live/voice-timeout"'
    ),
    "the timeout must reuse the shared withTimeout helper"
  );
});
