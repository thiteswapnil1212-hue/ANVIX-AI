import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// P6 AuthGate timeout (2026-12-01): "Checking your session…" could
// show forever — AuthProvider's getSession() has no timeout and the
// gate had no fallback. After 5 s of loading the gate must offer the
// way out ("Having trouble? Go to sign-in" → /auth).
//
// No jsdom in this suite, so — like the P0b/P3/P5 tests — these pin
// the mechanism the live check verifies (throttle the auth endpoint,
// confirm the fallback appears within ~5 s and the link works).
const authGate = readFileSync(
  new URL("./AuthGate.tsx", import.meta.url),
  "utf8"
);

test("AuthGate: a 5s timer sets timedOut while loading", () => {
  assert.ok(
    authGate.includes("setTimeout(() => setTimedOut(true), 5_000)"),
    "AuthGate must arm a 5,000 ms timer that sets timedOut"
  );
  assert.ok(
    authGate.includes("const [timedOut, setTimedOut] = useState(false)"),
    "AuthGate must hold timedOut state"
  );
  // The timer only runs while loading, and is cleared on unmount /
  // when loading resolves.
  assert.ok(
    authGate.includes("if (!loading) return;"),
    "the timeout effect must not run once loading resolves"
  );
});

test("AuthGate: loading past 5s shows the sign-in fallback", () => {
  assert.ok(
    authGate.includes("{loading && timedOut && ("),
    "the fallback must render only while still loading past the timeout"
  );
  assert.ok(
    authGate.includes("Having trouble?"),
    "the fallback must say the session check is having trouble"
  );
  assert.ok(
    authGate.includes('href="/auth"'),
    "the fallback must link to /auth"
  );
  assert.ok(
    authGate.includes("Go to sign-in"),
    "the fallback link must read 'Go to sign-in'"
  );
});
