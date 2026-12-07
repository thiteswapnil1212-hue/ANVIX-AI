import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// A-P2-4: the usage meter counts ATTEMPTS, not successes, in every
// scope. Chat/agent counted before the model call; build/generate
// counted only after a successful generation, so the same failed
// attempt moved the meter in one scope and was invisible in another.
//
// Route modules are not importable under
// `node --experimental-strip-types` (extensionless imports plus the
// `@/...` alias), so — like the P1-13 webhook test — these pin the
// ordering in source; the live check verifies the behaviour (a
// failed build/generate moves its meter by one, like a failed chat).
function read(rel: string): string {
  return readFileSync(new URL(rel, import.meta.url), "utf8");
}

test("A-P2-4: /api/build records the attempt before generation starts", () => {
  const route = read("./build/route.ts");
  const recordAt = route.indexOf('recordUsage(\n    "build",');
  assert.ok(recordAt !== -1, "build must record usage");
  assert.ok(
    route.indexOf("await generateProjectTextWithFallback") > recordAt,
    "build must record before the model call, not after success"
  );
  assert.ok(
    !route.includes("count this finished build"),
    "the success-only comment must be gone"
  );
  assert.ok(
    route.includes("count this ATTEMPT"),
    "the attempts semantic must be stated at the record site"
  );
});

test("A-P2-4: /api/generate records the attempt before generation starts", () => {
  const route = read("./generate/route.ts");
  const recordAt = route.indexOf('recordUsage(\n    "generate",');
  assert.ok(recordAt !== -1, "generate must record usage");
  assert.ok(
    route.indexOf("startGeminiStream(models, prompt)") > recordAt,
    "generate must record before the model call, not after success"
  );
  assert.ok(
    !route.includes("count this finished generation"),
    "the success-only comment must be gone"
  );
  assert.ok(
    route.includes("count this ATTEMPT"),
    "the attempts semantic must be stated at the record site"
  );
});

test("A-P2-4: chat/agent still record before the model call (no regression)", () => {
  const chat = read("./chat/route.ts");
  const chatRecordAt = chat.indexOf('recordUsage("chat", callerIdentity)');
  assert.ok(chatRecordAt !== -1, "chat must record usage");
  assert.ok(
    chat.indexOf("new GoogleGenerativeAI(resolvedKey.key)") > chatRecordAt,
    "chat must record before the model client is used"
  );

  const agent = read("./agent/route.ts");
  const agentRecordAt = agent.indexOf('recordUsage("agent"');
  assert.ok(agentRecordAt !== -1, "agent must record usage");
  assert.ok(
    agent.indexOf("await runAgentService") > agentRecordAt,
    "agent must record before the agent service runs"
  );

  const agentStream = read("./agent/stream/route.ts");
  const streamRecordAt = agentStream.indexOf('recordUsage("agent"');
  assert.ok(streamRecordAt !== -1, "agent/stream must record usage");
  assert.ok(
    agentStream.indexOf("new ReadableStream") > streamRecordAt,
    "agent/stream must record before streaming starts"
  );

  const buildStream = read("./build/stream/route.ts");
  const buildStreamRecordAt = buildStream.indexOf('recordUsage(\n    "build",');
  assert.ok(buildStreamRecordAt !== -1, "build/stream must record usage");
  assert.ok(
    buildStream.indexOf("new ReadableStream") > buildStreamRecordAt,
    "build/stream must record before streaming starts"
  );
});

test("A-P2-4: the meter header states the attempts semantic for G-01", () => {
  const meter = read("../../lib/usage/meter.ts");
  assert.ok(
    meter.includes("counts ATTEMPTS, not"),
    "lib/usage/meter.ts must record the chosen semantic"
  );
  assert.ok(
    meter.includes("G-01"),
    "the header must point the caps lane at this semantic"
  );
});
