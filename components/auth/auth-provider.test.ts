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
  // the inferred-labels cache + signal store and unbind both —
  // otherwise the next user of a shared browser inherits the
  // previous user's suggestions and assistant ranking. A1 item 6:
  // the inferred-labels unbind now happens inside
  // resetPersonalisationProfileSession (which also re-arms the
  // once-per-session inference trigger for the next user).
  assert.ok(
    signOutBody.includes("clearCachedInferredLabels()"),
    "signOut must clear the cached inferred labels"
  );
  assert.ok(
    signOutBody.includes("clearSignalStore()"),
    "signOut must clear the signal store"
  );
  assert.ok(
    signOutBody.includes("resetPersonalisationProfileSession()"),
    "signOut must reset the personalisation session (re-arms the inference trigger and unbinds the inferred-labels cache, A1 item 6)"
  );
  assert.ok(
    signOutBody.includes("setSignalStoreUserId(null)"),
    "signOut must unbind the signal store"
  );
  // A1 item 43 supersedes the old success-only rule: the local
  // clears ALWAYS run, even when the server sign-out fails — local
  // per-account data must not survive a failed sign-out and leak
  // to the next user of a shared browser. Only the session state
  // (setSession(null)) and the true return stay gated on success.
  const clearAt = signOutBody.indexOf("clearStoredOpenRouterKey()");
  const failureReturn = signOutBody.indexOf("if (signOutFailed) return false;");
  assert.ok(
    failureReturn !== -1 && failureReturn > clearAt,
    "the failed-sign-out return must come AFTER the local clears, not before them"
  );
  // The personalisation clears run after the compare-key clear,
  // and the session reset runs after the clears — the reset
  // unbinds, so the clears must still address the bound user's
  // keys.
  const labelsClearAt = signOutBody.indexOf("clearCachedInferredLabels()");
  const resetAt = signOutBody.indexOf("resetPersonalisationProfileSession()");
  assert.ok(
    clearAt !== -1 && clearAt < labelsClearAt && labelsClearAt < resetAt,
    "the personalisation clears must run after the compare-key clear and before the session reset"
  );
  assert.ok(
    provider.includes(
      'import { USE_OWN_KEY_STORAGE_KEY } from "@/lib/byok/client"'
    ),
    "the BYOK flag key must come from its single source of truth"
  );
  assert.ok(
    provider.includes("clearStoredOpenRouterKey") &&
      provider.includes('} from "@/lib/compare-client";'),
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

test("A6 item 34: the sign-out GitHub disconnect is bounded by a 2 s timeout", () => {
  const signOutAt = provider.indexOf("const signOut = useCallback");
  assert.ok(signOutAt !== -1, "signOut must exist");
  const signOutBody = provider.slice(signOutAt);
  // The disconnect is a best-effort cookie clear, but it ran as an
  // unbounded fetch ahead of the real sign-out, so a cold or stalled
  // /api/github/disconnect round-trip held the UI on "Signing out…"
  // for ~10 s. It must be raced against a short bound.
  assert.ok(
    provider.includes("const GITHUB_DISCONNECT_TIMEOUT_MS = 2_000;"),
    "the disconnect step must be bounded at 2 s"
  );
  const disconnectAt = signOutBody.indexOf("/api/github/disconnect");
  assert.ok(disconnectAt !== -1, "signOut must still call the disconnect route");
  const disconnectWindow = signOutBody.slice(
    Math.max(0, disconnectAt - 600),
    disconnectAt + 300
  );
  assert.ok(
    disconnectWindow.includes("withTimeout("),
    "the disconnect fetch must be raced against the timeout"
  );
  assert.ok(
    disconnectWindow.includes("GITHUB_DISCONNECT_TIMEOUT_MS"),
    "the disconnect race must use the disconnect bound"
  );
  // The bound must cover header retrieval too: getAuthHeaders() calls
  // getSession(), which has no timeout of its own — awaiting it
  // outside the race would leave the same hang in place.
  assert.ok(
    disconnectWindow.includes("await getAuthHeaders()"),
    "the disconnect headers must be fetched inside the bounded step"
  );
  // Best-effort semantics preserved: a timed-out (or otherwise
  // failed) disconnect must NOT fail sign-out — the failure is
  // swallowed and the server sign-out still runs.
  const catchAt = signOutBody.indexOf("// Ignore: the cookie clear is best-effort.");
  assert.ok(
    catchAt !== -1 && catchAt > disconnectAt,
    "a failed/timed-out disconnect must be ignored, not fail sign-out"
  );
  const disconnectBlock = signOutBody.slice(disconnectAt, catchAt);
  assert.ok(
    !disconnectBlock.includes("return false"),
    "the disconnect step must never return false from signOut"
  );
  // The disconnect still runs first, while the session is valid
  // (the route requires ANVIX auth), and before the real sign-out.
  const supabaseSignOutAt = signOutBody.indexOf("supabase.auth.signOut()");
  assert.ok(
    disconnectAt !== -1 &&
      supabaseSignOutAt !== -1 &&
      disconnectAt < supabaseSignOutAt,
    "the disconnect must still run before the Supabase sign-out"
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

// F-P2-1 (session-hydration race): the landing first painted the
// logged-out variant ("Sign In") and then flipped to the signed-in
// Account menu, because getSession() and the subscription each owned
// the first paint and either could resolve loading with user null
// while the other still had a session to deliver. The fix is a
// single agreement rule: a session from either path wins at once,
// a null is only a vote, and signed-out resolves only when both
// paths agree there is no session.
test("F-P2-1: first paint resolves only when both session paths agree", () => {
  // Neither path may resolve loading with user null on its own:
  // the old unconditional shapes must be gone.
  assert.ok(
    !provider.includes("setSession(data.session);\n        setLoading(false);"),
    "getSession must not resolve loading unconditionally — its result goes through the agreement rule"
  );
  assert.ok(
    provider.includes("applyInitialSession(data.session)"),
    "the getSession result must go through the agreement rule"
  );
  assert.ok(
    provider.includes('if (event === "INITIAL_SESSION") {\n        applyInitialSession(nextSession);'),
    "INITIAL_SESSION must go through the same agreement rule"
  );
  // A session always wins over a null from the other path: once
  // one is seen, later nulls are ignored, never clobber it.
  assert.ok(
    provider.includes("if (sawSession || initialResolved) return;"),
    "a null vote after a session (or after resolution) must be ignored"
  );
  assert.ok(
    provider.includes("if (nullVotes >= 2 && !cancelled) {"),
    "signed-out must resolve only on the second null vote"
  );
  // The subscription must not set state after unmount.
  const subAt = provider.indexOf("supabase.auth.onAuthStateChange");
  assert.ok(subAt !== -1, "the subscription must exist");
  const subBody = provider.slice(subAt, subAt + 400);
  assert.ok(
    subBody.includes("if (cancelled) return;"),
    "the subscription callback must check cancelled before setting state"
  );
  // The 10 s bound still covers a hung check: a hang fallback
  // resolves loading (never the session) if INITIAL_SESSION never
  // arrives, and it is cleaned up on unmount.
  assert.ok(
    provider.includes("const hangFallback = setTimeout(() => {"),
    "a hang fallback must exist for a missing INITIAL_SESSION"
  );
  assert.ok(
    provider.includes("clearTimeout(hangFallback);"),
    "the hang fallback must be cleared on unmount"
  );
});
