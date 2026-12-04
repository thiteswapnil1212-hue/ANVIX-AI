import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// P2-22: GET /api/models exposes whether a Groq key is configured
// server-side, so the Model Guide can show the Groq Deep-chain
// cards as Ready instead of Locked when the server has the key.
//
// No component/route harness in this suite, so — like the P1-13
// webhook test — these pin the mechanism in source; the live check
// (open the Model Guide with a Groq key configured) is the real
// proof. The critical invariant is negative: the response must
// never carry the key or any fragment of it.
const route = readFileSync(new URL("./route.ts", import.meta.url), "utf8");

test("P2-22: /api/models returns the Groq-configured boolean and nothing else", () => {
  assert.ok(
    route.includes("groqConfigured: isGroqConfigured(process.env.GROQ_API_KEY)"),
    "the route must answer with the boolean from isGroqConfigured"
  );
  // The response shape is exactly one boolean field.
  const json = route.slice(route.indexOf("NextResponse.json({"));
  assert.ok(
    json.includes("groqConfigured:"),
    "the JSON body must carry groqConfigured"
  );
  assert.ok(
    !/apiKey|gsk-|keyLast4|secret/i.test(
      json.slice(0, json.indexOf("});") + 3)
    ),
    "the JSON body must not carry a key, a key fragment, or a secret"
  );
  // No other env var is read — the flag is the only thing the
  // route knows about the server.
  const envReads = route.match(/process\.env\.[A-Z_]+/g) ?? [];
  assert.deepEqual(
    envReads,
    ["process.env.GROQ_API_KEY"],
    "the route must read only GROQ_API_KEY, and only through isGroqConfigured"
  );
});

test("P2-22: /api/models is public by design and rate-limited", () => {
  // Public: the flag is deployment-level, not user data, and the
  // Guide must show the honest state to signed-out guests too —
  // so no requireAuthedServerContext / getBearerToken gate.
  assert.ok(
    !route.includes("requireAuthedServerContext"),
    "the flag route must not require a session (guests need it too)"
  );
  assert.ok(
    !route.includes("getBearerToken"),
    "the flag route must not read any auth token"
  );
  // Rate-limited like the other public paths.
  assert.ok(
    route.includes('enforceRateLimit(request, "models"'),
    "the flag route must be rate-limited"
  );
  // Never dynamic-per-user: force-dynamic + nodejs runtime, same
  // as the other API routes.
  assert.ok(route.includes('export const dynamic = "force-dynamic"'));
  assert.ok(route.includes('export const runtime = "nodejs"'));
});
