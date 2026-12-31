import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

/**
 * ANVIX as an MCP client.
 *
 * The agent loop can ask a remote MCP server what tools it offers and
 * call the curated read-only subset (lib/mcp/registry.ts). The first
 * (and only allow-listed) server is GitHub's MCP server — the obvious
 * first outside tool for a code-building app. Other hosts are
 * refused: ANVIX must not become a generic proxy to arbitrary servers
 * with the user's tokens.
 *
 * The caller's token is passed per request and never stored or logged
 * here (storage, when the user pastes a PAT, lives encrypted in
 * lib/mcp/connections.ts). If the server rejects the token, the error
 * is reported honestly — there is no ANVIX-side GitHub account
 * involved.
 *
 * Timeouts fit inside the agentic loop's 15 s step timeout with
 * headroom for executor overhead: connect 3 s, one tool call 9 s
 * (12 s total, never racing the step timeout at the boundary).
 * One connection per operation, always closed in `finally`.
 */

export const ALLOWED_MCP_SERVER_HOSTS = [
  "api.githubcopilot.com", // GitHub's remote MCP server
] as const;

export const GITHUB_MCP_SERVER_URL =
  "https://api.githubcopilot.com/mcp/";

export const MCP_CONNECT_TIMEOUT_MS = 3_000;
export const MCP_CALL_TIMEOUT_MS = 9_000;
/** Raw tool-result text kept before the loop's finding cap. Sized
 *  to the loop brief (not dead headroom): enough for head+tail
 *  sampling of a large file, small enough to bound memory. */
export const MCP_RESULT_TEXT_CAP = 8_000;

export interface RemoteMcpTool {
  name: string;
  description: string;
  /** The server's own input schema, kept (discovery/verification). */
  inputSchema?: unknown;
}

export type ListRemoteToolsResult =
  | { success: true; tools: RemoteMcpTool[] }
  | { success: false; error: string };

export type CallRemoteToolResult =
  | { success: true; text: string }
  | { success: false; error: string };

export function isAllowedMcpServerUrl(rawUrl: string): boolean {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return false;
  }
  if (url.protocol !== "https:") return false;
  if (url.port !== "" && url.port !== "443") return false;
  if (url.username || url.password) return false;
  if (
    !(ALLOWED_MCP_SERVER_HOSTS as readonly string[]).includes(url.hostname)
  ) {
    return false;
  }
  // Pin the path too (audit M2): host-only acceptance let any path
  // on the GitHub MCP host through. Only the documented MCP
  // endpoints (full and read-only) are allow-listed.
  return ["/mcp", "/mcp/", "/mcp/readonly", "/mcp/readonly/"].includes(
    url.pathname
  );
}

function notAllowListed(): { success: false; error: string } {
  return {
    success: false,
    error:
      "That MCP server is not allow-listed. Only GitHub's MCP server (api.githubcopilot.com) is supported.",
  };
}

function errorMessage(): string {
  // Never pass upstream error text to callers/UI (it can carry
  // request details); the outcome is what callers act on.
  return "Could not reach the MCP server.";
}

async function connectClient(
  serverUrl: string,
  token: string | undefined,
  connectTimeoutMs: number,
  signal?: AbortSignal
): Promise<Client> {
  const headers: Record<string, string> = {};
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  const client = new Client({ name: "anvix-ai", version: "0.1.0" });
  const transport = new StreamableHTTPClientTransport(
    new URL(serverUrl),
    { requestInit: { headers } }
  );
  try {
    await client.connect(transport, {
      timeout: connectTimeoutMs,
      ...(signal ? { signal } : {}),
    });
  } catch (error) {
    await client.close().catch(() => undefined);
    throw error;
  }
  return client;
}

/**
 * List the tools a remote MCP server offers (connect-time discovery:
 * verifies the server answers and the token works). `token` is sent
 * as a Bearer token to that server only. Always closes the client.
 */
export async function listRemoteMcpTools(
  serverUrl: string,
  options: {
    githubToken?: string;
    token?: string;
    timeoutMs?: number;
    signal?: AbortSignal;
  } = {}
): Promise<ListRemoteToolsResult> {
  if (!isAllowedMcpServerUrl(serverUrl)) {
    return notAllowListed();
  }

  const timeoutMs = options.timeoutMs ?? MCP_CONNECT_TIMEOUT_MS;
  let client: Client | null = null;
  try {
    client = await connectClient(
      serverUrl,
      options.token ?? options.githubToken,
      timeoutMs,
      options.signal
    );
    const { tools } = await client.listTools(undefined, {
      timeout: MCP_CALL_TIMEOUT_MS,
      ...(options.signal ? { signal: options.signal } : {}),
    });
    return {
      success: true,
      tools: tools.map((tool) => ({
        name: tool.name,
        description: tool.description ?? "",
        inputSchema: tool.inputSchema,
      })),
    };
  } catch {
    return { success: false, error: errorMessage() };
  } finally {
    await client?.close().catch(() => undefined);
  }
}

/**
 * Extract the text of an MCP tool result.
 *
 * GitHub's `get_file_contents` returns TWO blocks: a `text` block
 * with only "successfully downloaded text file (SHA: …)" and a
 * `resource` block whose `resource.text` is the actual file body
 * (audit 2026-12-31 C-1 — collecting only `type:"text"` discarded
 * every file read and the answer hallucinated behind a "Done"
 * row). Resource text, resource links and (when nothing else
 * carries text) structuredContent are therefore collected too.
 * A confirmation-only result with no content block is a FAILURE,
 * never a success. Pure — unit-tested without a server.
 */
const CONFIRMATION_ONLY_PATTERN =
  /^successfully downloaded\b[^\n]*\(SHA:\s*[0-9a-f]+\)\.?$/i;

export function extractMcpTextContent(result: unknown): CallRemoteToolResult {
  if (!result || typeof result !== "object") {
    return { success: false, error: "The tool returned no result." };
  }
  const record = result as Record<string, unknown>;
  const content = Array.isArray(record.content) ? record.content : [];
  const texts: string[] = [];
  let sawNonText = false;
  let sawContentBlock = false;
  for (const part of content) {
    if (!part || typeof part !== "object") continue;
    const item = part as Record<string, unknown>;
    if (item.type === "text" && typeof item.text === "string") {
      texts.push(item.text);
    } else if (
      item.type === "resource" &&
      item.resource &&
      typeof item.resource === "object"
    ) {
      const resource = item.resource as Record<string, unknown>;
      if (typeof resource.text === "string" && resource.text.trim()) {
        sawContentBlock = true;
        const uri =
          typeof resource.uri === "string" ? resource.uri.trim() : "";
        texts.push(uri ? `[resource: ${uri}]\n${resource.text}` : resource.text);
      } else {
        // Binary/blob resource (resource.blob): not usable as text.
        sawNonText = true;
      }
    } else if (item.type === "resource_link") {
      const uri = typeof item.uri === "string" ? item.uri.trim() : "";
      const name = typeof item.name === "string" ? item.name.trim() : "";
      if (uri) {
        sawContentBlock = true;
        texts.push(name ? `[resource: ${name} (${uri})]` : `[resource: ${uri}]`);
      } else {
        sawNonText = true;
      }
    } else {
      sawNonText = true;
    }
  }
  if (texts.length === 0 && record.structuredContent !== undefined) {
    try {
      const structured = JSON.stringify(record.structuredContent);
      if (structured && structured !== "{}" && structured !== "null") {
        texts.push(structured);
        sawContentBlock = true;
      }
    } catch {
      // Unserialisable structured content is dropped, not guessed.
    }
  }
  const text = texts.join("\n").trim();
  if (record.isError === true) {
    return {
      success: false,
      error: text ? text.slice(0, 300) : "The tool reported an error.",
    };
  }
  if (!text) {
    return {
      success: false,
      error: sawNonText
        ? "The tool returned non-text content, which ANVIX cannot use yet."
        : "The tool returned an empty result.",
    };
  }
  if (!sawContentBlock && CONFIRMATION_ONLY_PATTERN.test(text)) {
    return {
      success: false,
      error:
        "The tool confirmed a download but returned no file content.",
    };
  }
  if (text.length > MCP_RESULT_TEXT_CAP) {
    const marker = "\n…[tool result truncated]\n";
    const keep = MCP_RESULT_TEXT_CAP - marker.length;
    const head = Math.ceil(keep / 2);
    return {
      success: true,
      text: text.slice(0, head) + marker + text.slice(text.length - (keep - head)),
    };
  }
  return { success: true, text };
}

/**
 * Call one tool on a remote MCP server. The caller is responsible for
 * only ever naming a curated registry tool with validated args — this
 * function enforces the host allow-list and the timeouts, not the
 * tool choice. Always closes the client.
 */
export async function callRemoteMcpTool(
  serverUrl: string,
  toolName: string,
  args: Record<string, string | number | boolean>,
  options: {
    token?: string;
    connectTimeoutMs?: number;
    callTimeoutMs?: number;
    signal?: AbortSignal;
  } = {}
): Promise<CallRemoteToolResult> {
  if (!isAllowedMcpServerUrl(serverUrl)) {
    return notAllowListed();
  }

  let client: Client | null = null;
  try {
    client = await connectClient(
      serverUrl,
      options.token,
      options.connectTimeoutMs ?? MCP_CONNECT_TIMEOUT_MS,
      options.signal
    );
    const result = await client.callTool(
      { name: toolName, arguments: args },
      undefined,
      {
        timeout: options.callTimeoutMs ?? MCP_CALL_TIMEOUT_MS,
        ...(options.signal ? { signal: options.signal } : {}),
      }
    );
    return extractMcpTextContent(result);
  } catch {
    return { success: false, error: errorMessage() };
  } finally {
    await client?.close().catch(() => undefined);
  }
}
