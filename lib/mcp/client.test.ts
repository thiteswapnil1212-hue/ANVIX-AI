import test from "node:test";
import assert from "node:assert/strict";
import {
  GITHUB_MCP_SERVER_URL,
  isAllowedMcpServerUrl,
  listRemoteMcpTools,
} from "./client.ts";

test("only GitHub's MCP server host is allow-listed, https only", () => {
  assert.equal(isAllowedMcpServerUrl(GITHUB_MCP_SERVER_URL), true);
  assert.equal(
    isAllowedMcpServerUrl("https://api.githubcopilot.com/mcp/"),
    true
  );
  assert.equal(
    isAllowedMcpServerUrl("http://api.githubcopilot.com/mcp/"),
    false
  );
  assert.equal(isAllowedMcpServerUrl("https://evil.example.com/mcp"), false);
  assert.equal(isAllowedMcpServerUrl("https://github.com/mcp"), false);
  assert.equal(isAllowedMcpServerUrl("not a url"), false);
});

test("listRemoteMcpTools refuses a non-allow-listed server without network", async () => {
  const result = await listRemoteMcpTools("https://evil.example.com/mcp");
  assert.equal(result.success, false);
  if (!result.success) {
    assert.match(result.error, /not allow-listed/);
  }
});

import {
  callRemoteMcpTool,
  extractMcpTextContent,
  MCP_CALL_TIMEOUT_MS,
  MCP_CONNECT_TIMEOUT_MS,
  MCP_RESULT_TEXT_CAP,
} from "./client.ts";

test("callRemoteMcpTool refuses a non-allow-listed server without network", async () => {
  const result = await callRemoteMcpTool(
    "https://evil.example.com/mcp",
    "get_file_contents",
    { owner: "octo", repo: "hello" }
  );
  assert.equal(result.success, false);
  if (!result.success) assert.match(result.error, /not allow-listed/);
});

test("timeouts fit inside the loop's 15s step timeout", () => {
  assert.equal(MCP_CONNECT_TIMEOUT_MS, 5_000);
  assert.equal(MCP_CALL_TIMEOUT_MS, 10_000);
  assert.ok(MCP_CONNECT_TIMEOUT_MS + MCP_CALL_TIMEOUT_MS <= 15_000);
});

test("extractMcpTextContent joins text parts and caps size", () => {
  const result = extractMcpTextContent({
    content: [
      { type: "text", text: "line one" },
      { type: "text", text: "line two" },
    ],
  });
  assert.deepEqual(result, { success: true, text: "line one\nline two" });

  const big = extractMcpTextContent({
    content: [{ type: "text", text: "x".repeat(MCP_RESULT_TEXT_CAP + 500) }],
  });
  assert.equal(big.success, true);
  if (big.success) assert.equal(big.text.length, MCP_RESULT_TEXT_CAP);
});

test("extractMcpTextContent is honest about errors and non-text", () => {
  const errored = extractMcpTextContent({
    isError: true,
    content: [{ type: "text", text: "Not Found" }],
  });
  assert.deepEqual(errored, { success: false, error: "Not Found" });

  const image = extractMcpTextContent({
    content: [{ type: "image", data: "...", mimeType: "image/png" }],
  });
  assert.equal(image.success, false);
  if (!image.success) assert.match(image.error, /non-text/);

  assert.equal(extractMcpTextContent(null).success, false);
  assert.equal(extractMcpTextContent({ content: [] }).success, false);
});
