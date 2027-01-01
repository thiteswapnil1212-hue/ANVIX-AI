import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// A-P2-3 (agent half) needs NO fix, and this file pins why:
// every tool-error string in lib/agent/tools.ts is a deterministic
// local string (fixed messages + the model-supplied path/tool name),
// the catch blocks only re-emit messages from normalizeProjectPath
// (fixed strings), and the service catch in lib/agent/agent.ts
// already classifies everything else to generic strings — so no
// upstream provider text can reach the client through the agent
// route's `response.error`.
//
// Route modules are not importable under
// `node --experimental-strip-types` (extensionless imports plus the
// `@/...` alias), so — like the P1-13 webhook test — these pin the
// behaviour in source.
function read(rel: string): string {
  return readFileSync(new URL(rel, import.meta.url), "utf8");
}

test("A-P2-3: agent tool errors carry no upstream provider text (already safe)", () => {
  const tools = read("../../lib/agent/tools.ts");
  // Every tool error is a fixed local string, or a fixed string +
  // the model-supplied path/tool name. No provider/quota text.
  assert.ok(
    !tools.includes("quota") && !tools.includes("provider"),
    "tool errors must contain no provider/quota vocabulary"
  );
  assert.ok(
    tools.includes("File not found:"),
    "the path-echo error shape must be the known local one"
  );
  const agent = read("../../lib/agent/agent.ts");
  const toolErrorAt = agent.indexOf("error: result.error");
  assert.ok(toolErrorAt !== -1, "the tool-error passthrough must exist");
  // The service catch classifies everything else to generic strings.
  assert.ok(
    agent.includes('"Agent request failed. Please try again."'),
    "the service catch must classify non-tool failures generically"
  );
  assert.ok(
    agent.includes("P2-31: the raw upstream message used to fall through"),
    "the classification must be the documented P2-31 fix"
  );
});
