import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// A-P2-15 (2026-12-07, audit: no rate limit on read-only/status
// routes, no brute-force throttle on the secret-gated routes): each
// of the ten routes below must call the standard enforceRateLimit
// wrapper at its recorded budget, before doing any auth, secret
// check, or work. No jsdom in this suite, so these tests pin the
// mechanism the live check verifies, so a later edit cannot
// silently drop a limit. Budgets: status/meter/share reads 30/min
// per caller (per IP where the route is public); the public push
// config and the two secret-gated routes 60/min per IP — generous
// on purpose, so legitimate Telegram redelivery and the once-a-minute
// scheduler are never throttled. The google-auth starter is 10/min,
// the same budget as the GitHub auth starter: an OAuth flow starts
// once per connect.
const apiDir = dirname(fileURLToPath(import.meta.url));

const routes: Array<{
  path: string;
  scope: string;
  limit: number;
  before: string[];
}> = [
  {
    path: "github/status/route.ts",
    scope: "github-status",
    limit: 30,
    before: ["requireAuthedServerContext("],
  },
  {
    path: "integrations/google/auth/route.ts",
    scope: "google-auth",
    limit: 10,
    before: ["getAuthedCaller("],
  },
  {
    path: "integrations/google/status/route.ts",
    scope: "google-status",
    limit: 30,
    before: ["getAuthedCaller(", "isGoogleOAuthConfigured("],
  },
  {
    path: "notifications/email/status/route.ts",
    scope: "email-status",
    limit: 30,
    before: ["getAuthenticatedCaller("],
  },
  {
    path: "notifications/telegram/status/route.ts",
    scope: "telegram-status",
    limit: 30,
    before: ["getAuthenticatedCaller("],
  },
  { path: "usage/route.ts", scope: "usage", limit: 30, before: ["requireAuthedServerContext("] },
  {
    path: "share/[token]/route.ts",
    scope: "share-read",
    limit: 30,
    before: ["isShareToken("],
  },
  {
    path: "push/config/route.ts",
    scope: "push-config",
    limit: 60,
    before: ["isPushConfigured("],
  },
  {
    path: "tasks/run/route.ts",
    scope: "tasks-run",
    limit: 60,
    // The helper is defined above the handler, so pin the CALL site,
    // not the definition.
    before: ["if (!isAuthorized(request))"],
  },
  {
    path: "telegram/webhook/route.ts",
    scope: "telegram-webhook",
    limit: 60,
    before: ["isTelegramConfigured(", "x-telegram-bot-api-secret-token"],
  },
];

for (const { path, scope, limit, before } of routes) {
  test(`A-P2-15: ${path} rate-limits at ${limit}/min under scope "${scope}"`, () => {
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
    assert.match(
      source,
      new RegExp(`"${scope}",\\s*${limit},\\s*60_000`),
      `${path} must limit scope "${scope}" at ${limit}/min (${limit}, 60_000)`
    );
    // The limit runs before any auth, secret check, or work: the
    // first enforceRateLimit call must come before the first of the
    // route's gate markers.
    const limitAt = source.indexOf("enforceRateLimit(");
    for (const marker of before) {
      const markerAt = source.indexOf(marker);
      assert.ok(
        limitAt !== -1 && markerAt !== -1 && limitAt < markerAt,
        `${path} must rate-limit before ${marker}`
      );
    }
  });
}

test("A-P2-15: user-keys stays a pure re-export of the BYOK routes (0 commits)", () => {
  const source = readFileSync(join(apiDir, "user-keys/route.ts"), "utf8");
  assert.ok(
    source.includes(`export { DELETE, GET, POST } from "../byok/route";`),
    "user-keys must re-export the BYOK handlers unchanged"
  );
  assert.ok(
    !source.includes("export async function"),
    "user-keys must have no handler of its own to limit — its POST/DELETE inherit BYOK's byok-verify limit"
  );
});
