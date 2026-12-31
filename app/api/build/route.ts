import { enforceRateLimit, resolveRateLimitKey } from "@/lib/rate-limit";
import { requireAuthedServerContext } from "@/lib/supabase/server-auth";
import { callerIdentity, recordUsage } from "@/lib/usage/meter";
import { flushUsageInBackground } from "@/lib/usage/server-flush";
import { enforceDailyAllowance } from "../_lib/daily-allowance";

import { GoogleGenerativeAI } from "@google/generative-ai";
import { NextResponse } from "next/server";

import { generateProjectTextWithFallback } from "@/lib/gemini/fallback";
import { applyFixFiles, autoFixProject } from "@/lib/gemini/autofix";
import {
  BUILD_THINKING_LEVEL,
  thinkingConfig,
} from "@/lib/gemini/model-config";
import { validateGeneratedProjectFiles } from "@/lib/project/validate";
import {
  GENERATION_MODELS,
  MAX_PROMPT_LENGTH,
  PROJECT_RESPONSE_SCHEMA,
  SYSTEM_INSTRUCTION,
} from "@/lib/gemini/build-prompt";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;


type BuildRequestBody = {
  prompt?: unknown;
};

function jsonError(error: string, status: number) {
  return NextResponse.json(
    {
      success: false,
      error,
    },
    { status }
  );
}

export async function POST(req: Request) {
  const limited = await enforceRateLimit(req, "build", 6, 60_000);
  if (limited) return limited;

  // Fail-closed auth wall: no valid session, no build.
  const authed = await requireAuthedServerContext(req);
  if (authed instanceof Response) return authed;

  let body: BuildRequestBody;

  try {
    body = (await req.json()) as BuildRequestBody;
  } catch (error) {
    console.error("Invalid JSON in request to /api/build:", error);
    return jsonError("Invalid JSON", 400);
  }

  const prompt = body?.prompt;

  if (typeof prompt !== "string") {
    return jsonError("Prompt is required", 400);
  }

  const normalizedPrompt = prompt.trim();

  if (!normalizedPrompt) {
    return jsonError("Prompt cannot be empty", 400);
  }

  if (normalizedPrompt.length < 3) {
    return jsonError("Prompt is too short", 400);
  }

  if (normalizedPrompt.length > MAX_PROMPT_LENGTH) {
    return jsonError("Prompt is too long", 400);
  }

  const apiKey = process.env.GEMINI_API_KEY;

  if (!apiKey) {
    console.error("GEMINI_API_KEY is not set on the server");
    return jsonError("Server configuration error", 500);
  }

  // Quota meter: count this ATTEMPT, before generation starts — the
  // A-P2-4 semantic for all six metered routes. A failed call still
  // burned provider quota, so counting only finished builds hid
  // real usage from the meter (and would under-count the day caps
  // are enforced against, G-01). Best-effort flush — see the image
  // route.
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

  try {
    console.info("[ANVIX BUILD] Starting generation", {
      models: GENERATION_MODELS.join(", "),
      promptLength: normalizedPrompt.length,
    });

    const project = await generateProjectTextWithFallback(apiKey, normalizedPrompt, (key, modelName) => {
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
    });
    // Auto-fix: deterministic validation first, one model fix pass
    // only when real errors exist. A failed fix pass keeps the original
    // project — the summary below says what is still broken.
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
      const fix = await autoFixProject(apiKey, project, issues);
      if (fix && fix.files.length > 0) {
        finalProject = applyFixFiles(project, fix.files);
        autoFix = {
          issues: errorMessages,
          fixedFileCount: fix.files.length,
          remainingIssues: validateGeneratedProjectFiles(finalProject)
            .filter((issue) => issue.severity === "error")
            .map((issue) => issue.message),
          applied: true,
          error: undefined,
        };
      } else if (fix?.error) {
        // The fix pass ran but produced nothing usable — say why, so the
        // failure is visible instead of silently keeping broken files.
        autoFix.error = fix.error;
      }
    }

    console.info("[ANVIX BUILD] Successful generation", {
      projectName: finalProject.name,
      fileCount: finalProject.files.length,
      models: GENERATION_MODELS.join(", "),
      autoFixApplied: autoFix.applied,
      autoFixRemaining: autoFix.remainingIssues.length,
    });

    return NextResponse.json({
      success: true,
      project: finalProject,
      autoFix,
    });
  } catch (error) {
    console.error("[ANVIX BUILD] Project generation failed", {
      models: GENERATION_MODELS.join(", "),
      promptLength: normalizedPrompt.length,
      error: error instanceof Error ? error.message : "Unknown error",
    });

    // The raw message classifies the failure only — it is already in
    // the server log above and must never reach the client (P2-31).
    const message =
      error instanceof Error
        ? error.message
        : "Failed to generate project";

    const status =
      message === "Gemini request timed out"
        ? 504
        : message.startsWith("Gemini returned") ||
            message.startsWith("Generated project") ||
            message.startsWith("Gemini response")
          ? 502
          : 503;

    return jsonError(
      status === 504
        ? "Generation timed out. Please try again."
        : status === 502
          ? "The AI service returned an unexpected response. Please try again."
          : "AI service is currently unavailable",
      status
    );
  }
}
