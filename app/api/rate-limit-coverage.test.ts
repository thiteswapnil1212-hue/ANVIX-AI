import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// A-P1-4 (2026-12-07, audit: seven state-changing routes with no rate
// limit): each of the seven routes must call the standard
// enforceRateLimit wrapper at 10/min per caller, before doing any
// mutation. No jsdom in this suite, so these tests pin the mechanism
// the live check verifies, so a later edit cannot silently drop a
// limit. The google-complete pin below also guards the single-use
// setup cookie: a 429 must return WITHOUT clearing it, so a
// rate-limited attempt can be retried.
const apiDir = dirname(fileURLToPath(import.meta.url));

const routes: Array<{ path: string; scope: string }> = [
  { path: "push/subscribe/route.ts", scope: "push-subscribe" },
  { path: "push/unsubscribe/route.ts", scope: "push-unsubscribe" },
  {
    path: "notifications/telegram/unlink/route.ts",
    scope: "telegram-unlink",
  },
  { path: "v1/keys/[id]/revoke/route.ts", scope: "api-key-revoke" },
  { path: "github/disconnect/route.ts", scope: "github-disconnect" },
  {
    path: "integrations/google/complete/route.ts",
    scope: "google-complete",
  },
  {
    path: "integrations/google/disconnect/route.ts",
    scope: "google-disconnect",
  },
];

for (const { path, scope } of routes) {
  test(`A-P1-4: ${path} rate-limits at 10/min under scope "${scope}"`, () => {
    const source = readFileSync(join(apiDir, path), "utf8");
    assert.match(
      source,
      /import \{ enforceRateLimit \} from "@\/lib\/rate-limit";/,
      `${path} must import enforceRateLimit`
    );
    assert.ok(
      source.includes(`enforceRateLimit(`),
      `${path} must call enforceRateLimit`
    );
    assert.ok(
      source.includes(`"${scope}", 10, 60_000`),
      `${path} must limit scope "${scope}" at 10/min (10, 60_000)`
    );
    // The limit runs before any auth or mutation: the first
    // enforceRateLimit call must come before the first auth call.
    // (The request variable is named request, _request, or req
    // depending on the route, so match the call itself.)
    const limitAt = source.indexOf("enforceRateLimit(");
    const authAt = Math.min(
      ...["getAuthenticatedCaller(", "getAuthedCaller(", "requireAuthedServerContext("]
        .map((fn) => source.indexOf(fn))
        .filter((at) => at !== -1)
    );
    assert.ok(
      limitAt !== -1 && limitAt < authAt,
      `${path} must rate-limit before authenticating`
    );
  });
}

test("A-P1-4: google-complete 429 does not clear the single-use setup cookie", () => {
  const source = readFileSync(
    join(apiDir, "integrations/google/complete/route.ts"),
    "utf8"
  );
  const limitedReturn = source.indexOf("if (limited) return limited;");
  assert.ok(limitedReturn !== -1, "complete must return the 429 directly");
  const firstClear = source.indexOf("clearCookie(");
  assert.ok(
    limitedReturn < firstClear,
    "the 429 return must come before any clearCookie call, so the cookie survives for a retry"
  );
});
