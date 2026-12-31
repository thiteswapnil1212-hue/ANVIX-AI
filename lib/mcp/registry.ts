/**
 * Curated MCP server registry (MCP Phase 1, 2026-12-14).
 *
 * ANVIX is an MCP *client* for a hard-coded list of trusted remote
 * servers — never a generic proxy to arbitrary URLs with the user's
 * tokens (that principle predates this lane, see lib/mcp/client.ts).
 * Phase 1 ships exactly one server: GitHub's hosted MCP server in
 * its read-only mode (`/mcp/readonly`), so write tools are not even
 * offered by the server — defence in depth beyond ANVIX's own
 * allow-list below.
 *
 * The curated tool subset is what the Deep-mode planner sees: ~10
 * read tools with one-line descriptions and trimmed argument schemas.
 * GitHub's full readonly catalogue (~28 tools, ~75 KB of definitions)
 * is far too much for a Flash-Lite planner prompt, and per chat
 * request there is NO discovery call — this catalogue, from code, is
 * the whole contract. Discovery (`tools/list`) happens only at
 * connect time in Settings, to verify the server answers and the
 * token works ("Connected · N tools available").
 *
 * Tool names are GitHub's documented readonly names as of
 * 2026-12-14 (`issue_read` / `pull_request_read` are the renamed
 * successors of `get_issue` / `get_pull_request`). Exact names and
 * argument shapes still need a live `tools/list` check with a real
 * token — the connect-time discovery count in Settings makes drift
 * visible instead of silent. Classification (read/write) is
 * ANVIX-side here, never trusted from the server's annotations.
 */

export type McpServerId = "github";

export type McpToolClassification = "read" | "write";

export interface McpToolArg {
  name: string;
  type: "string" | "number" | "boolean";
  required: boolean;
  /** One short phrase, planner-facing. */
  hint: string;
  /** Allowed string values (case-insensitive match, canonical kept). */
  enum?: readonly string[];
  /** Number args must be whole numbers. */
  integer?: boolean;
  /** Inclusive numeric bounds; out-of-range optional values clamp. */
  min?: number;
  max?: number;
  /** String shape the value must match to be accepted. */
  pattern?: RegExp;
}

export interface McpToolDefinition {
  /** Server-side tool name, exactly as sent in `tools/call`. */
  name: string;
  serverId: McpServerId;
  classification: McpToolClassification;
  /** One line for the planner prompt. */
  description: string;
  /** Plain-language label for the chat step row. */
  label: string;
  args: McpToolArg[];
}

export interface McpServerDefinition {
  id: McpServerId;
  displayName: string;
  /** Streamable HTTP endpoint. Read-only variant where one exists. */
  url: string;
  /** One honest line for Settings. No invented capability claims. */
  description: string;
  tools: McpToolDefinition[];
}

const owner: McpToolArg = {
  name: "owner",
  type: "string",
  required: true,
  hint: "repository owner (user or org login)",
  pattern: /^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?$/,
};
const repo: McpToolArg = {
  name: "repo",
  type: "string",
  required: true,
  hint: "repository name, without the owner",
  pattern: /^[A-Za-z0-9._-]+$/,
};
const perPage: McpToolArg = {
  name: "perPage",
  type: "number",
  required: false,
  hint: "how many results (keep small, e.g. 10)",
  integer: true,
  min: 1,
  max: 100,
};

export const GITHUB_MCP_READONLY_URL =
  "https://api.githubcopilot.com/mcp/readonly";

export const MCP_REGISTRY: McpServerDefinition[] = [
  {
    id: "github",
    displayName: "GitHub",
    url: GITHUB_MCP_READONLY_URL,
    description:
      "Read your GitHub repositories, files, issues and pull requests inside Deep-mode chat. Read-only — ANVIX cannot change anything on GitHub.",
    tools: [
      {
        name: "get_file_contents",
        serverId: "github",
        classification: "read",
        description:
          "Read a file (or list a folder) in a repository.",
        label: "Reading a file on GitHub",
        args: [
          owner,
          repo,
          {
            name: "path",
            type: "string",
            required: false,
            hint: "file or folder path; omit for the repo root",
            pattern: /^(?!\/)(?!.*(?:^|\/)\.\.(?:\/|$))[^\\\u0000-\u001f]+$/,
          },
          {
            name: "ref",
            type: "string",
            required: false,
            hint: "branch, tag or commit; omit for the default branch",
            pattern: /^[^\s\\\u0000-\u001f]+$/,
          },
        ],
      },
      {
        name: "search_code",
        serverId: "github",
        classification: "read",
        description:
          "Search code across GitHub (GitHub search syntax, e.g. repo:owner/name term).",
        label: "Searching code on GitHub",
        args: [
          {
            name: "query",
            type: "string",
            required: true,
            hint: "GitHub code-search query",
          },
          perPage,
        ],
      },
      {
        name: "search_repositories",
        serverId: "github",
        classification: "read",
        description: "Search repositories by name or topic.",
        label: "Searching repositories on GitHub",
        args: [
          {
            name: "query",
            type: "string",
            required: true,
            hint: "repository search query",
          },
          perPage,
        ],
      },
      {
        name: "list_branches",
        serverId: "github",
        classification: "read",
        description: "List a repository's branches.",
        label: "Listing branches on GitHub",
        args: [owner, repo],
      },
      {
        name: "list_commits",
        serverId: "github",
        classification: "read",
        description:
          "List recent commits in a repository (optionally on one branch).",
        label: "Listing commits on GitHub",
        args: [
          owner,
          repo,
          {
            name: "sha",
            type: "string",
            required: false,
            hint: "branch or commit to list from; omit for default",
            pattern: /^[^\s\\\u0000-\u001f]+$/,
          },
          perPage,
        ],
      },
      {
        name: "get_commit",
        serverId: "github",
        classification: "read",
        description: "Read one commit: message and changed files.",
        label: "Reading a commit on GitHub",
        args: [
          owner,
          repo,
          {
            name: "sha",
            type: "string",
            required: true,
            hint: "commit SHA",
            pattern: /^[^\s\\\u0000-\u001f]+$/,
          },
        ],
      },
      {
        name: "list_issues",
        serverId: "github",
        classification: "read",
        description: "List issues in a repository.",
        label: "Listing issues on GitHub",
        args: [
          owner,
          repo,
          {
            name: "state",
            type: "string",
            required: false,
            hint: "OPEN or CLOSED; omit for open",
            enum: ["OPEN", "CLOSED"],
          },
          perPage,
        ],
      },
      {
        name: "issue_read",
        serverId: "github",
        classification: "read",
        description: "Read one issue with its body and comments.",
        label: "Reading an issue on GitHub",
        args: [
          {
            name: "method",
            type: "string",
            required: true,
            hint: "always \"get\"",
            enum: ["get"],
          },
          owner,
          repo,
          {
            name: "issue_number",
            type: "number",
            required: true,
            hint: "issue number",
            integer: true,
            min: 1,
          },
        ],
      },
      {
        name: "list_pull_requests",
        serverId: "github",
        classification: "read",
        description: "List pull requests in a repository.",
        label: "Listing pull requests on GitHub",
        args: [
          owner,
          repo,
          {
            name: "state",
            type: "string",
            required: false,
            hint: "open, closed or all; omit for open",
            enum: ["open", "closed", "all"],
          },
          perPage,
        ],
      },
      {
        name: "pull_request_read",
        serverId: "github",
        classification: "read",
        description:
          "Read one pull request: description, changed files, reviews.",
        label: "Reading a pull request on GitHub",
        args: [
          {
            name: "method",
            type: "string",
            required: true,
            hint: "always \"get\"",
            enum: ["get"],
          },
          owner,
          repo,
          {
            name: "pullNumber",
            type: "number",
            required: true,
            hint: "pull request number",
            integer: true,
            min: 1,
          },
        ],
      },
    ],
  },
];

export function getMcpServer(
  serverId: string
): McpServerDefinition | null {
  return MCP_REGISTRY.find((server) => server.id === serverId) ?? null;
}

export function getMcpTool(
  serverId: string,
  toolName: string
): McpToolDefinition | null {
  const server = getMcpServer(serverId);
  return server?.tools.find((tool) => tool.name === toolName) ?? null;
}

/**
 * The planner-facing catalogue for the enabled servers: compact,
 * one tool per line, trimmed args. This is the ONLY tool information
 * the planner prompt carries — no discovery call per chat request.
 */
export function buildMcpCataloguePrompt(
  serverIds: McpServerId[]
): string {
  const lines: string[] = [];
  for (const serverId of serverIds) {
    const server = getMcpServer(serverId);
    if (!server) continue;
    lines.push(`${server.displayName} tools (server: "${server.id}", read-only):`);
    for (const tool of server.tools) {
      const args = tool.args
        .map(
          (arg) =>
            `${arg.name}${arg.required ? "" : "?"}: ${arg.type} (${arg.hint})`
        )
        .join(", ");
      lines.push(`- ${tool.name} — ${tool.description} Args: {${args}}`);
    }
  }
  return lines.join("\n");
}

/**
 * Validate planner-supplied args against the curated definition.
 * Unknown args are dropped (the planner inventing a parameter must
 * not reach GitHub), wrong-typed / out-of-enum / malformed args
 * are dropped (or fail the step when required), numbers must be
 * integers in range when the definition says so, and a missing
 * required arg fails the step honestly. Returns the cleaned args,
 * or null when a required arg is missing/unusable. (Audit M2:
 * shape-only validation let `state:"OPEN; DROP"`, `perPage:-99999`,
 * `issue_number:1.5` and `method:"get_comments"` through.)
 */
export function validateMcpToolArgs(
  tool: McpToolDefinition,
  rawArgs: unknown
): Record<string, string | number | boolean> | null {
  if (!rawArgs || typeof rawArgs !== "object" || Array.isArray(rawArgs)) {
    return tool.args.some((arg) => arg.required) ? null : {};
  }
  const record = rawArgs as Record<string, unknown>;
  const cleaned: Record<string, string | number | boolean> = {};
  for (const arg of tool.args) {
    const value = record[arg.name];
    if (value === undefined || value === null || value === "") {
      if (arg.required) return null;
      continue;
    }
    let accepted: string | number | boolean | undefined;
    if (arg.type === "string" && typeof value === "string") {
      const trimmed = value.trim().slice(0, 500);
      if (arg.enum) {
        accepted = arg.enum.find(
          (allowed) => allowed.toLowerCase() === trimmed.toLowerCase()
        );
      } else if (
        trimmed &&
        !/[\u0000-\u001f\u007f]/.test(trimmed) &&
        (!arg.pattern || arg.pattern.test(trimmed)) &&
        !(arg.name === "repo" && (trimmed === "." || trimmed === ".."))
      ) {
        accepted = trimmed;
      }
    } else if (arg.type === "number") {
      const numeric =
        typeof value === "number" && Number.isFinite(value)
          ? value
          : typeof value === "string" && /^-?\d+$/.test(value.trim())
            ? Number(value.trim())
            : undefined;
      if (numeric !== undefined) {
        if (arg.integer && !Number.isInteger(numeric)) {
          accepted = undefined;
        } else if (
          arg.required &&
          ((arg.min !== undefined && numeric < arg.min) ||
            (arg.max !== undefined && numeric > arg.max))
        ) {
          accepted = undefined;
        } else {
          // Optional out-of-range values clamp to the bound instead
          // of reaching GitHub as -99999 / 100000.
          accepted = Math.min(
            arg.max ?? numeric,
            Math.max(arg.min ?? numeric, numeric)
          );
        }
      }
    } else if (arg.type === "boolean" && typeof value === "boolean") {
      accepted = value;
    }
    if (accepted === undefined) {
      if (arg.required) return null;
      continue;
    }
    cleaned[arg.name] = accepted;
  }
  return cleaned;
}

/**
 * Does this question look like it needs the connected GitHub tools?
 *
 * The Deep-mode loop normally runs only after the Groq phase fails;
 * for a GitHub question that would mean the tools almost never run.
 * When a connection is enabled AND this heuristic matches, the chat
 * route runs the loop loop-first (the planner still decides — it may
 * answer `direct`). Non-matching questions keep today's behaviour
 * exactly: no planner call, trap/compute paths untouched. Bare
 * generic words ("I have an issue with my laptop") do NOT match —
 * issue/commit/branch need repo/GitHub context (audit M1) — while
 * "what does my README say?" does.
 */
const GITHUB_QUESTION_PATTERN =
  /\b(github|repo|repository|repositories|codebase|readme)\b|\bpull request\b|\bpr\s*#?\d+\b|\b[\w.-]+\/[\w.-]+\b.*\b(file|code|readme|issue|pr|commit|branch)\b|\b(issue|commit|branch)(e?s)?\b[^.?!]{0,40}\b(repo|repository|github|codebase)\b|\bmy (code|commits|branches|pull requests)\b/i;

export function looksLikeGitHubQuestion(prompt: string): boolean {
  return GITHUB_QUESTION_PATTERN.test(prompt);
}

/** Plain-language step label, with the target when args name one. */
export function mcpStepLabel(
  tool: McpToolDefinition,
  args: Record<string, string | number | boolean>
): string {
  const ownerArg = typeof args.owner === "string" ? args.owner : null;
  const repoArg = typeof args.repo === "string" ? args.repo : null;
  const pathArg = typeof args.path === "string" ? args.path : null;
  const where =
    ownerArg && repoArg ? ` from ${ownerArg}/${repoArg}` : "";
  const what = pathArg ? ` ${pathArg}` : "";
  return `${tool.label}${what}${where}`;
}
