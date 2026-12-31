import test from "node:test";
import assert from "node:assert/strict";
import {
  GITHUB_MCP_READONLY_URL,
  MCP_REGISTRY,
  buildMcpCataloguePrompt,
  getMcpServer,
  getMcpTool,
  looksLikeGitHubQuestion,
  mcpStepLabel,
  validateMcpToolArgs,
} from "./registry.ts";

test("registry ships GitHub read-only only, curated subset", () => {
  assert.equal(MCP_REGISTRY.length, 1);
  const github = getMcpServer("github");
  assert.ok(github);
  assert.equal(github.url, GITHUB_MCP_READONLY_URL);
  assert.match(github.url, /\/mcp\/readonly$/);
  assert.ok(github.tools.length >= 8 && github.tools.length <= 12);
  for (const tool of github.tools) {
    assert.equal(tool.classification, "read", tool.name);
    assert.equal(tool.serverId, "github");
    assert.ok(tool.description.length > 0 && !tool.description.includes("\n"));
  }
  const names = github.tools.map((tool) => tool.name);
  for (const expected of [
    "get_file_contents",
    "search_code",
    "list_issues",
    "issue_read",
    "list_pull_requests",
    "pull_request_read",
    "list_commits",
  ]) {
    assert.ok(names.includes(expected), expected);
  }
  assert.equal(getMcpServer("notion"), null);
  assert.equal(getMcpTool("github", "create_issue"), null);
});

test("catalogue prompt is compact and names every curated tool", () => {
  const catalogue = buildMcpCataloguePrompt(["github"]);
  for (const tool of getMcpServer("github")!.tools) {
    assert.ok(catalogue.includes(tool.name), tool.name);
  }
  // The planner prompt must stay small — the full GitHub catalogue
  // (~75 KB) is exactly what curation avoids.
  assert.ok(catalogue.length < 4000, String(catalogue.length));
  assert.equal(buildMcpCataloguePrompt([]), "");
});

test("validateMcpToolArgs drops unknown/wrong args, requires required", () => {
  const tool = getMcpTool("github", "get_file_contents")!;
  assert.deepEqual(
    validateMcpToolArgs(tool, {
      owner: "octo",
      repo: "hello",
      path: "README.md",
      evil: "drop me",
      ref: 42,
    }),
    { owner: "octo", repo: "hello", path: "README.md" }
  );
  assert.equal(validateMcpToolArgs(tool, { owner: "octo" }), null);
  assert.equal(validateMcpToolArgs(tool, null), null);
  assert.equal(validateMcpToolArgs(tool, "nope"), null);

  const issue = getMcpTool("github", "issue_read")!;
  // Integer-as-string is accepted for number args; junk is not.
  assert.deepEqual(
    validateMcpToolArgs(issue, {
      method: "get",
      owner: "octo",
      repo: "hello",
      issue_number: "7",
    }),
    { method: "get", owner: "octo", repo: "hello", issue_number: 7 }
  );
  assert.equal(
    validateMcpToolArgs(issue, {
      method: "get",
      owner: "octo",
      repo: "hello",
      issue_number: "seven",
    }),
    null
  );
});

test("looksLikeGitHubQuestion gates the loop-first path", () => {
  assert.equal(
    looksLikeGitHubQuestion("What does the README in my repo say?"),
    true
  );
  assert.equal(
    looksLikeGitHubQuestion("List open issues on GitHub for octo/hello"),
    true
  );
  assert.equal(looksLikeGitHubQuestion("Summarise PR #12"), true);
  assert.equal(
    looksLikeGitHubQuestion("How many months have 28 days?"),
    false
  );
  assert.equal(looksLikeGitHubQuestion("Write a poem about rain"), false);
  assert.equal(looksLikeGitHubQuestion("987654321 x 123456789"), false);
});

test("mcpStepLabel names the target in plain language", () => {
  const tool = getMcpTool("github", "get_file_contents")!;
  assert.equal(
    mcpStepLabel(tool, { owner: "octo", repo: "hello", path: "README.md" }),
    "Reading a file on GitHub README.md from octo/hello"
  );
  const search = getMcpTool("github", "search_code")!;
  assert.equal(
    mcpStepLabel(search, { query: "repo:octo/hello TODO" }),
    "Searching code on GitHub"
  );
});


test("validateMcpToolArgs enforces enums, integer and range rules (M2)", () => {
  const issues = getMcpTool("github", "list_issues")!;
  assert.deepEqual(
    validateMcpToolArgs(issues, { owner: "octo", repo: "hello", state: "OPEN; DROP", perPage: -99999 }),
    { owner: "octo", repo: "hello", perPage: 1 }
  );
  assert.deepEqual(
    validateMcpToolArgs(issues, { owner: "octo", repo: "hello", state: "closed", perPage: 2.7 }),
    { owner: "octo", repo: "hello", state: "CLOSED" }
  );
  const issue = getMcpTool("github", "issue_read")!;
  assert.equal(
    validateMcpToolArgs(issue, { method: "get_comments", owner: "octo", repo: "hello", issue_number: 3 }),
    null
  );
  assert.equal(
    validateMcpToolArgs(issue, { method: "get", owner: "octo", repo: "hello", issue_number: 1.5 }),
    null
  );
  const file = getMcpTool("github", "get_file_contents")!;
  assert.deepEqual(
    validateMcpToolArgs(file, { owner: "octo", repo: "hello", path: "../secret" }),
    { owner: "octo", repo: "hello" }
  );
  assert.equal(
    validateMcpToolArgs(file, { owner: "octo org", repo: "hello" }),
    null
  );
});

test("looksLikeGitHubQuestion: generic issue is not GitHub, README is (M1)", () => {
  assert.equal(looksLikeGitHubQuestion("I have an issue with my laptop battery"), false);
  assert.equal(looksLikeGitHubQuestion("What does my README say?"), true);
  assert.equal(looksLikeGitHubQuestion("Show recent commits in my repo"), true);
});
