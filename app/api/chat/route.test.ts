import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Chat route coverage (I-36): /api/chat was one of the two named
// routes with no test file at all.
//
// No jsdom in this suite and the route is not importable under
// node --experimental-strip-types (extensionless "@/" imports, and
// the file pulls in the Gemini/Groq clients at module scope), so —
// like the RAG documents and BYOK route tests — these pin the
// wiring in source: the order the guards run in, and the errors
// the route promises. Live behaviour (a signed-in send streams,
// an unsigned send 401s) is the parent's browser task after push
// + deploy.
const route = readFileSync(new URL("./route.ts", import.meta.url), "utf8");

function postBody(source: string): string {
  const start = source.indexOf("export async function POST(request: Request) {");
  assert.ok(start !== -1, "the POST handler must exist");
  return source.slice(start, start + 4000);
}

test("chat POST is rate-limited before auth", () => {
  const body = postBody(route);
  assert.ok(
    body.includes('enforceRateLimit(request, "chat", 30, 60_000)'),
    "POST must enforce a 30/min chat limit"
  );
  const limitAt = body.indexOf('"chat", 30, 60_000');
  const authAt = body.indexOf("requireAuthedServerContext(request)");
  assert.ok(limitAt !== -1 && authAt !== -1, "both calls must exist");
  assert.ok(
    limitAt < authAt,
    "the limiter must run before the auth wall, so hammering is absorbed before any session work"
  );
});

test("chat POST fails closed without a session", () => {
  const body = postBody(route);
  assert.ok(
    body.includes(
      "const authed = await requireAuthedServerContext(request);"
    ),
    "POST must resolve the authed context once, up front"
  );
  assert.ok(
    body.includes("if (authed instanceof Response) return authed;"),
    "a failed auth check must return the 401 response, never continue to the model"
  );
});

test("chat POST rejects a missing prompt with 400, not a model call", () => {
  const body = postBody(route);
  const promptAt = body.indexOf('error: "Prompt is required."');
  assert.ok(promptAt !== -1, "an empty prompt must get a 400");
  const jsonAt = body.indexOf('error: "Invalid JSON body."');
  assert.ok(jsonAt !== -1, "an unparseable body must get a 400");
  assert.ok(
    jsonAt < promptAt,
    "the JSON parse must run before the prompt check"
  );
});

test("chat POST runs on nodejs with a 120s budget", () => {
  // The agentic loop needs the long budget (40s loop inside
  // 120s max); an edge runtime or a short default would cut it.
  assert.ok(
    route.includes('export const runtime = "nodejs";'),
    "the route must run on nodejs"
  );
  assert.ok(
    route.includes("export const maxDuration = 120;"),
    "the route must keep its 120s max duration"
  );
});


test("chat POST caps the prompt (Dec 9 P1) and grounding note is evidence-based (H2)", () => {
  assert.ok(route.includes("MAX_CHAT_PROMPT_CHARS = 20_000"));
  assert.ok(route.includes("prompt.length > MAX_CHAT_PROMPT_CHARS"));
  assert.ok(
    route.includes("if (hasEvidence()) return;"),
    "grounding-degraded must not fire when tool/RAG findings informed the answer"
  );
  assert.ok(
    route.includes("emitGatheredSources();"),
    "Groq finishes must emit loop/RAG sources"
  );
});
