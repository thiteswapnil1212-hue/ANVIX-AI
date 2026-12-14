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
 * Timeouts fit inside the agentic loop's 15 s step timeout: connect
 * 5 s, one tool call 10 s. One connection per operation, always
 * closed in `finally`.
 */

export const ALLOWED_MCP_SERVER_HOSTS = [
  "api.githubcopilot.com", // GitHub's remote MCP server
] as const;

export const GITHUB_MCP_SERVER_URL =
  "https://api.githubcopilot.com/mcp/";

export const MCP_CONNECT_TIMEOUT_MS = 5_000;
export const MCP_CALL_TIMEOUT_MS = 10_000;
/** Raw tool-result text kept before the loop's 2000-char finding cap. */
export const MCP_RESULT_TEXT_CAP = 20_000;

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
  return (ALLOWED_MCP_SERVER_HOSTS as readonly string[]).includes(
    url.hostname
  );
}

function notAllowListed(): { success: false; error: string } {
  return {
    success: false,
    error:
      "That MCP server is not allow-listed. Only GitHub's MCP server (api.githubcopilot.com) is supported.",
  };
}

function errorMessage(error: unknown): string {
  return error instanceof Error
    ? error.message
    : "Could not reach the MCP server.";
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
  } catch (error) {
    return { success: false, error: errorMessage(error) };
  } finally {
    await client?.close().catch(() => undefined);
  }
}

/**
 * Extract the text of an MCP tool result. Phase 1 is text-only:
 * non-text content (images, blobs) is reported as such and dropped,
 * never passed to the model as if it were text. Pure — unit-tested
 * without a server.
 */
export function extractMcpTextContent(result: unknown): CallRemoteToolResult {
  if (!result || typeof result !== "object") {
    return { success: false, error: "The tool returned no result." };
  }
  const record = result as Record<string, unknown>;
  const content = Array.isArray(record.content) ? record.content : [];
  const texts: string[] = [];
  let sawNonText = false;
  for (const part of content) {
    if (!part || typeof part !== "object") continue;
    const item = part as Record<string, unknown>;
    if (item.type === "text" && typeof item.text === "string") {
      texts.push(item.text);
    } else {
      sawNonText = true;
    }
  }
  const text = texts.join("\n").trim();
  if (record.isError === true) {
    return {
      success: false,
      error: text
        ? text.slice(0, 300)
        : "The tool reported an error.",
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
  return { success: true, text: text.slice(0, MCP_RESULT_TEXT_CAP) };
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
  } catch (error) {
    return { success: false, error: errorMessage(error) };
  } finally {
    await client?.close().catch(() => undefined);
  }
}
