import { runAgentService, type AgentProgressEvent } from "@/lib/agent/agent";
import { enforceRateLimit } from "@/lib/rate-limit";
import { requireAuthedServerContext } from "@/lib/supabase/server-auth";
import { resolveCallerApiKey } from "@/lib/byok/key-resolution";
import { recordUsage } from "@/lib/usage/meter";
import { flushUsageInBackground } from "@/lib/usage/server-flush";
import { enforceDailyAllowance } from "../../_lib/daily-allowance";
import { isGeneratedProject, type GeneratedProject } from "@/lib/project/project-schema";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;


const MAX_PROMPT_LENGTH = 20000;
const MAX_PROJECT_NAME_LENGTH = 200;
const MAX_PROJECT_FILES = 200;
const MAX_PROJECT_FILE_PATH_LENGTH = 500;
const MAX_PROJECT_FILE_LANGUAGE_LENGTH = 50;
const MAX_PROJECT_FILE_CONTENT_LENGTH = 200_000;
const MAX_PROJECT_TOTAL_CONTENT_LENGTH = 1_000_000;


type StreamEvent =
  | { type: "agent_start" }
  | AgentProgressEvent
  | { type: "agent_complete"; project: GeneratedProject }
  | { type: "error"; message: string };

function jsonError(error: string, status: number) {
  return Response.json(
    { success: false, error },
    { status }
  );
}

function validateProjectPath(filePath: string) {
  const normalized = filePath.trim().replace(/\\/g, "/");

  if (
    !normalized ||
    normalized.includes("\0") ||
    normalized.includes("..") ||
    normalized.startsWith("/") ||
    /^[a-zA-Z]:\//.test(normalized) ||
    normalized.split("/").some((part) => !part || part === ".")
  ) {
    throw new Error("Project contains an invalid file path");
  }
}

function validateProject(payload: unknown): GeneratedProject {
  if (!isGeneratedProject(payload)) {
    throw new Error("Project payload is invalid");
  }

  if (!payload.name.trim() || payload.files.length === 0) {
    throw new Error("Project must include a name and at least one file");
  }
  if (payload.name.trim().length > MAX_PROJECT_NAME_LENGTH) {
    throw new Error("Project name is too long");
  }
  if (payload.files.length > MAX_PROJECT_FILES) {
    throw new Error(`Project has too many files (max ${MAX_PROJECT_FILES})`);
  }

  const paths = new Set<string>();

  for (const file of payload.files) {
    validateProjectPath(file.path);

    if (!file.language.trim() || !file.content.trim()) {
      throw new Error("Project files must include language and content");
    }
    if (file.path.trim().length > MAX_PROJECT_FILE_PATH_LENGTH) {
      throw new Error("Project file path is too long");
    }
    if (file.language.trim().length > MAX_PROJECT_FILE_LANGUAGE_LENGTH) {
      throw new Error("Project file language is too long");
    }
    if (file.content.length > MAX_PROJECT_FILE_CONTENT_LENGTH) {
      throw new Error("Project file is too large");
    }

    const normalizedPath = file.path.trim().replace(/\\/g, "/");
    if (paths.has(normalizedPath)) {
      throw new Error(`Project contains a duplicate file: ${normalizedPath}`);
    }
    paths.add(normalizedPath);
  }

  const totalContentLength = payload.files.reduce(
    (sum, file) => sum + file.content.length,
    0
  );
  if (totalContentLength > MAX_PROJECT_TOTAL_CONTENT_LENGTH) {
    throw new Error("Project content is too large");
  }

  return {
    name: payload.name.trim(),
    framework: "nextjs",
    files: payload.files.map((file) => ({
      path: file.path.trim().replace(/\\/g, "/"),
      content: file.content,
      language: file.language.trim(),
    })),
  };
}

function getErrorMessage(error: unknown) {
  return error instanceof Error ? error.message : "Agent request failed";
}

function encodeEvent(event: StreamEvent) {
  return `${JSON.stringify(event)}\n`;
}

export async function POST(request: Request) {
  const limited = await enforceRateLimit(request, "agent-stream", 15, 60_000);
  if (limited) return limited;

  // Fail-closed auth wall: no valid session, no agent stream.
  const authed = await requireAuthedServerContext(request);
  if (authed instanceof Response) return authed;

  let body: Record<string, unknown>;

  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return jsonError("Invalid JSON", 400);
  }

  if (typeof body.prompt !== "string" || !body.prompt.trim()) {
    return jsonError("Prompt is required", 400);
  }

  if (body.prompt.trim().length > MAX_PROMPT_LENGTH) {
    return jsonError("Prompt is too long", 400);
  }

  let project: GeneratedProject;
  try {
    project = validateProject(body.project);
  } catch (error) {
    return jsonError(getErrorMessage(error), 400);
  }

  // BYOK: the caller's own key when they asked for it and one is stored,
  // else the shared server key. Resolved before the stream starts so a
  // missing key fails fast instead of mid-stream.
  const resolvedKey = await resolveCallerApiKey(request, {
    useOwnKey: body.useOwnKey === true,
    sharedKey: process.env.GEMINI_API_KEY,
    verifiedUserId: authed.userId,
  });
  if (!resolvedKey.key) {
    return jsonError("Gemini API key is not configured.", 500);
  }
  // Narrowed to a string here; the stream closure below cannot narrow
  // `resolvedKey.key` itself, so capture it in a local.
  const agentApiKey = resolvedKey.key;

  // Quota meter: count this request (hourly-aggregated). The caller
  // is always a signed-in user past the gate above — never an IP.
  // Daily free allowance (audit U1): shared-key callers only;
  // own-key (BYOK) runs are exempt.
  if (resolvedKey.source !== "byok") {
    const overAllowance = await enforceDailyAllowance(
      authed.client,
      authed.userId,
      "agent"
    );
    if (overAllowance) return overAllowance;
  }

  recordUsage("agent", `user:${authed.userId}`);
  flushUsageInBackground(request);

  const encoder = new TextEncoder();
  let streamClosed = false;

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const emit = (event: StreamEvent) => {
        if (streamClosed || request.signal.aborted) {
          return;
        }
        controller.enqueue(encoder.encode(encodeEvent(event)));
      };

      const closeStream = () => {
        if (!streamClosed) {
          streamClosed = true;
          controller.close();
        }
      };

      request.signal.addEventListener(
        "abort",
        () => {
          streamClosed = true;
        },
        { once: true }
      );

      void (async () => {
        emit({ type: "agent_start" });

        try {
          const response = await runAgentService({
            prompt: body.prompt as string,
            project,
            signal: request.signal,
            onEvent: emit,
            apiKey: agentApiKey,
          });

          if (streamClosed || request.signal.aborted) {
            return;
          }

          if (!response.success) {
            emit({
              type: "error",
              message: response.error || response.message || "Agent failed",
            });
            return;
          }

          // The edited project is the whole point of the run: send it
          // back, or the workspace can never apply the agent's edits.
          // (Before this, agent_complete carried no payload and every
          // edit was computed server-side and then discarded.)
          emit({ type: "agent_complete", project: response.project ?? project });
        } catch (error) {
          const rawMessage = getErrorMessage(error);
          // P2-31: never leak the provider URL or raw quota payload
          // to the client — quota/provider failures get plain,
          // actionable messages, and anything unclassified gets a
          // generic message too (the raw text used to fall through
          // here). The detail goes to the server log, not the event.
          console.error("[ANVIX AGENT STREAM] Request failed:", rawMessage);
          emit({
            type: "error",
            message: /429|quota/i.test(rawMessage)
              ? "AI quota is exhausted right now — please wait a bit and try again."
              : /GoogleGenerativeAI Error|\b404\b|\b500\b|\b502\b|\b503\b|\b504\b|not found|no longer available/i.test(
                  rawMessage
                )
                ? "AI service is currently unavailable. Please try again shortly."
                : "Agent request failed. Please try again.",
          });
        } finally {
          closeStream();
        }
      })();
    },
    cancel() {
      streamClosed = true;
    },
  });

  return new Response(stream, {
    headers: {
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "X-Accel-Buffering": "no",
    },
  });
}