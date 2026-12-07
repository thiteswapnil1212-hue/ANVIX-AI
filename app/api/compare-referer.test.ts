import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// A-P2-16: Compare sent `HTTP-Referer: https://anvix.ai`, a domain
// the app does not live on — OpenRouter attributed comparisons to
// the wrong domain. The referer must be the real deployment origin.
//
// Route modules are not importable under
// `node --experimental-strip-types` (extensionless imports plus the
// `@/...` alias), so — like the P1-13 webhook test — this pins the
// value in source.
function read(rel: string): string {
  return readFileSync(new URL(rel, import.meta.url), "utf8");
}

test("A-P2-16: /api/compare sends the real deployment origin as referer", () => {
  const route = read("./compare/route.ts");
  assert.ok(
    !route.includes('"HTTP-Referer": "https://anvix.ai"'),
    "the referer must no longer claim https://anvix.ai"
  );
  assert.ok(
    route.includes("process.env.NEXT_PUBLIC_SITE_URL"),
    "the referer must come from NEXT_PUBLIC_SITE_URL when set"
  );
  assert.ok(
    route.includes('"https://anvix-ai.vercel.app"'),
    "the referer must fall back to the real deployment origin"
  );
});
