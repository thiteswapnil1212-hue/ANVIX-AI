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
  // Path/port are pinned too, not just the host (audit M2).
  assert.equal(
    isAllowedMcpServerUrl("https://api.githubcopilot.com/mcp/readonly"),
    true
  );
  assert.equal(
    isAllowedMcpServerUrl("https://api.githubcopilot.com/other"),
    false
  );
  assert.equal(
    isAllowedMcpServerUrl("https://api.githubcopilot.com:8443/mcp/"),
    false
  );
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
  assert.equal(MCP_CONNECT_TIMEOUT_MS, 3_000);
  assert.equal(MCP_CALL_TIMEOUT_MS, 9_000);
  // Headroom under the 15s step race, not exactly equal to it (M4).
  assert.ok(MCP_CONNECT_TIMEOUT_MS + MCP_CALL_TIMEOUT_MS < 15_000);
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
  if (big.success) {
    assert.equal(big.text.length, MCP_RESULT_TEXT_CAP);
    assert.match(big.text, /truncated/);
  }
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


test("extractMcpTextContent includes resource-block file content (C-1 fixture)", () => {
  // The exact GitHub get_file_contents shape that shipped broken:
  // confirmation text block + resource block carrying the body.
  const result = extractMcpTextContent({
    content: [
      {
        type: "text",
        text: "successfully downloaded text file (SHA: abc123)",
      },
      {
        type: "resource",
        resource: {
          uri: "repo://octo/hello/contents/README.md",
          mimeType: "text/plain",
          text: "# Hello\nTurn ideas into working software.",
        },
      },
    ],
  });
  assert.equal(result.success, true);
  if (result.success) {
    assert.match(result.text, /Turn ideas into working software/);
    assert.match(result.text, /repo:\/\/octo\/hello\/contents\/README\.md/);
  }
});

test("confirmation-only and structuredContent results are handled honestly", () => {
  const confirmationOnly = extractMcpTextContent({
    content: [
      { type: "text", text: "successfully downloaded text file (SHA: abc123)" },
    ],
  });
  assert.equal(confirmationOnly.success, false);

  const structured = extractMcpTextContent({
    content: [],
    structuredContent: { name: "hello", stars: 3 },
  });
  assert.equal(structured.success, true);
  if (structured.success) assert.match(structured.text, /"stars":3/);

  const link = extractMcpTextContent({
    content: [
      { type: "resource_link", uri: "repo://octo/hello/contents/a.ts", name: "a.ts" },
    ],
  });
  assert.equal(link.success, true);
  if (link.success) assert.match(link.text, /a\.ts/);
});
