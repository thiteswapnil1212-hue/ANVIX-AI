import { enforceRateLimit, resolveRateLimitKey } from "@/lib/rate-limit";
import { requireAuthedServerContext } from "@/lib/supabase/server-auth";
import { callerIdentity, recordUsage } from "@/lib/usage/meter";
import { flushUsageInBackground } from "@/lib/usage/server-flush";
import { enforceDailyAllowance } from "../../_lib/daily-allowance";

import { GoogleGenerativeAI } from "@google/generative-ai";

import { streamProjectWithFallback } from "@/lib/gemini/stream";
import {
  applyFixFiles,
  autoFixProject,
} from "@/lib/gemini/autofix";
import {
  BUILD_THINKING_LEVEL,
  thinkingConfig,
} from "@/lib/gemini/model-config";
import {
  GENERATION_MODELS,
  MAX_PROMPT_LENGTH,
  PROJECT_RESPONSE_SCHEMA,
  SYSTEM_INSTRUCTION,
} from "@/lib/gemini/build-prompt";
import {
  validateGeneratedProjectFiles,
} from "@/lib/project/validate";
import type { GeneratedProject, ProjectFile } from "@/lib/project/project-schema";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * Streaming build generation (SSE).
 *
 * Same model chain, prompt and validation as /api/build — only the
 * delivery differs: file events arrive as the model finishes each file,
 * then one auto-fix pass runs when validation finds errors, then a
 * done event carries the final project plus the auto-fix summary.
 * If generation fails after files were already emitted, the client
 * keeps the partial file list and shows a retry; the stream never
 * pretends a partial project is complete.
 */

type StreamEvent =
  | { type: "status"; message: string }
  | { type: "model"; model: string }
  | { type: "file"; file: ProjectFile; replaces?: boolean }
  | {
      type: "done";
      project: GeneratedProject;
      autoFix: {
        issues: string[];
        fixedFileCount: number;
        remainingIssues: string[];
        applied: boolean;
      };
    }
  | { type: "error"; message: string };

function encodeEvent(event: StreamEvent): string {
  return `data: ${JSON.stringify(event)}\n\n`;
}

export async function POST(req: Request) {
  const limited = await enforceRateLimit(req, "build-stream", 6, 60_000);
  if (limited) return limited;

  // Fail-closed auth wall: no valid session, no build stream.
  const authed = await requireAuthedServerContext(req);
  if (authed instanceof Response) return authed;

  let prompt: unknown;
  try {
    prompt = (await req.json() as { prompt?: unknown }).prompt;
  } catch {
    return Response.json(
      { success: false, error: "Invalid JSON" },
      { status: 400 }
    );
  }

  if (typeof prompt !== "string") {
    return Response.json(
      { success: false, error: "Prompt is required" },
      { status: 400 }
    );
  }

  const normalizedPrompt = prompt.trim();
  if (!normalizedPrompt) {
    return Response.json(
      { success: false, error: "Prompt cannot be empty" },
      { status: 400 }
    );
  }
  if (normalizedPrompt.length < 3) {
    return Response.json(
      { success: false, error: "Prompt is too short" },
      { status: 400 }
    );
  }
  if (normalizedPrompt.length > MAX_PROMPT_LENGTH) {
    return Response.json(
      { success: false, error: "Prompt is too long" },
      { status: 400 }
    );
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    console.error("GEMINI_API_KEY is not set on the server");
    return Response.json(
      { success: false, error: "Server configuration error" },
      { status: 500 }
    );
  }

  // Quota meter: count this build before streaming starts, like the
  // chat route counts before generating. Best-effort flush — see the
  // image route.
  // Daily free allowance (audit U1): enforced before the attempt
  // is recorded. This route always runs on the shared key.
  const overAllowance = await enforceDailyAllowance(
    authed.client,
    authed.userId,
    "build"
  );
  if (overAllowance) return overAllowance;

  recordUsage(
    "build",
    callerIdentity(await resolveRateLimitKey(req, "build"))
  );
  flushUsageInBackground(req);

  const encoder = new TextEncoder();
  let streamClosed = false;

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const emit = (event: StreamEvent) => {
        if (streamClosed || req.signal.aborted) return;
        controller.enqueue(encoder.encode(encodeEvent(event)));
      };

      const closeStream = () => {
        if (!streamClosed) {
          streamClosed = true;
          controller.close();
        }
      };

      req.signal.addEventListener(
        "abort",
        () => {
          streamClosed = true;
        },
        { once: true }
      );

      void (async () => {
        try {
          emit({ type: "status", message: "Understanding your idea…" });

          const project = await streamProjectWithFallback(
            apiKey,
            normalizedPrompt,
            (key, modelName) => {
              const genAI = new GoogleGenerativeAI(key);
              return genAI.getGenerativeModel({
                model: modelName,
                systemInstruction: SYSTEM_INSTRUCTION,
                generationConfig: {
                  responseMimeType: "application/json",
                  responseSchema: PROJECT_RESPONSE_SCHEMA as never,
                  temperature: 0.2,
                  maxOutputTokens: 12000,
                  ...thinkingConfig(BUILD_THINKING_LEVEL),
                },
              });
            },
            {
              onModel: (model) => emit({ type: "model", model }),
              onFile: (file) => emit({ type: "file", file }),
            }
          );

          if (streamClosed || req.signal.aborted) return;

          let finalProject = project;
          const issues = validateGeneratedProjectFiles(project);
          const errorMessages = issues
            .filter((issue) => issue.severity === "error")
            .map((issue) => issue.message);

          let autoFix = {
            issues: errorMessages,
            fixedFileCount: 0,
            remainingIssues: errorMessages,
            applied: false,
            error: undefined as string | undefined,
          };

          if (errorMessages.length > 0) {
            emit({
              type: "status",
              message: `Checking the project — fixing ${errorMessages.length} issue${errorMessages.length === 1 ? "" : "s"}…`,
            });

            const fix = await autoFixProject(apiKey, project, issues);
            if (fix && fix.files.length > 0) {
              finalProject = applyFixFiles(project, fix.files);
              for (const file of fix.files) {
                emit({ type: "file", file, replaces: true });
              }
              const remaining = validateGeneratedProjectFiles(finalProject)
                .filter((issue) => issue.severity === "error")
                .map((issue) => issue.message);
              autoFix = {
                issues: errorMessages,
                fixedFileCount: fix.files.length,
                remainingIssues: remaining,
                applied: true,
                error: undefined,
              };
            } else if (fix?.error) {
              autoFix.error = fix.error;
            }
          }

          emit({ type: "done", project: finalProject, autoFix });
        } catch (error) {
          const message =
            error instanceof Error ? error.message : "Generation failed";
          console.error("[ANVIX BUILD STREAM] Generation failed", {
            models: GENERATION_MODELS.join(", "),
            promptLength: normalizedPrompt.length,
            error: message,
          });
          emit({
            type: "error",
            // P2-31: the raw message classifies the failure only — it
            // is already in the server log above and must never reach
            // the client (the Gemini-prefixed branch used to echo it).
            message:
              message === "Gemini request timed out"
                ? "Generation timed out. Please try again."
                : message.startsWith("Gemini returned") ||
                    message.startsWith("Generated project") ||
                    message.startsWith("Gemini response")
                  ? "The AI service returned an unexpected response. Please try again."
                  : "AI service is currently unavailable",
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
      "Content-Type": "text/event-stream; charset=utf-8",
      "X-Accel-Buffering": "no",
    },
  });
}
