import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// A-P2-2: a malformed body or an invalid prompt/text must not burn a
// daily-cap unit in the image or TTS lanes. The cap is consumed only
// for requests that pass validation.
//
// Route modules are not importable under
// `node --experimental-strip-types` (extensionless imports plus the
// `@/...` alias), so — like the P1-13 webhook test — these pin the
// ordering in source; the live check verifies the behaviour (an
// invalid image/TTS request leaves the daily counter unmoved).
function read(rel: string): string {
  return readFileSync(new URL(rel, import.meta.url), "utf8");
}

test("A-P2-2: /api/image validates the prompt before consuming the daily cap", () => {
  const route = read("./image/route.ts");
  const handler = route.slice(route.indexOf("async function handleImageRequest"));
  const capAt = handler.indexOf("enforceDailyCap(request, \"image\"");
  assert.ok(capAt !== -1, "image must still enforce its daily cap");
  assert.ok(
    handler.indexOf("await request.json()") < capAt,
    "the body must be parsed before the cap is consumed"
  );
  assert.ok(
    handler.indexOf("validateImagePrompt(body.prompt)") < capAt,
    "the prompt must be validated before the cap is consumed"
  );
  assert.ok(
    handler.indexOf("if (!validated.ok) return jsonError(validated.error, 400);") <
      capAt,
    "an invalid prompt must return 400 before the cap is consumed"
  );
  // The deliberate rule survives: a validated request that then fails
  // upstream still costs one unit.
  assert.ok(
    handler.includes("one user action still costs one daily-cap unit"),
    "the failed-upstream-costs-one-unit rule must stay documented"
  );
});

test("A-P2-2: /api/tts validates the text before consuming the daily cap", () => {
  const route = read("./tts/route.ts");
  const handler = route.slice(route.indexOf("export async function POST"));
  const capAt = handler.indexOf("enforceDailyCap(request, \"tts\"");
  assert.ok(capAt !== -1, "tts must still enforce its daily cap");
  assert.ok(
    handler.indexOf("await request.json()") < capAt,
    "the body must be parsed before the cap is consumed"
  );
  assert.ok(
    handler.indexOf("validateTtsText(parsed.text)") < capAt,
    "the text must be validated before the cap is consumed"
  );
  assert.ok(
    handler.indexOf("if (!validated.ok)") < capAt,
    "invalid text must return 400 before the cap is consumed"
  );
  // Deterministic pre-flight failures moved with validation: the
  // 410 free-window gate and the missing-key 503 must not burn a
  // unit either.
  assert.ok(
    handler.indexOf("isGeminiTtsFree()") < capAt,
    "the 410 free-window gate must run before the cap is consumed"
  );
  assert.ok(
    handler.indexOf("if (!apiKey)") < capAt,
    "the missing-key 503 must run before the cap is consumed"
  );
});
