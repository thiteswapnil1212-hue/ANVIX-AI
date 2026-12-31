import { NextResponse } from "next/server";
import { enforceRateLimit } from "@/lib/rate-limit";
import { requireAuthedServerContext } from "@/lib/supabase/server-auth";
import { resolveCallerApiKey } from "@/lib/byok/key-resolution";
import { recordUsage } from "@/lib/usage/meter";
import { flushUsageInBackground } from "@/lib/usage/server-flush";
import { enforceDailyAllowance } from "../_lib/daily-allowance";

import { runAgentService } from "@/lib/agent/agent";
import type { GeneratedProject } from "@/lib/project/project-schema";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;


const VALID_FRAMEWORKS = new Set(["nextjs"]);
// Audit 2026-12-31 H1/M1: prompt + project payload caps. The prompt
// cap matches /api/build and agent/stream (20,000 chars); project caps
// bound file count, per-file and total content so a signed-in caller
// cannot ride a multi-MB project into the shared-key model call.
const MAX_PROMPT_LENGTH = 20000;
const MAX_PROJECT_NAME_LENGTH = 200;
const MAX_PROJECT_FILES = 200;
const MAX_PROJECT_FILE_PATH_LENGTH = 500;
const MAX_PROJECT_FILE_LANGUAGE_LENGTH = 50;
const MAX_PROJECT_FILE_CONTENT_LENGTH = 200_000;
const MAX_PROJECT_TOTAL_CONTENT_LENGTH = 1_000_000;


function jsonError(error: string, status: number) {
  return NextResponse.json(
    {
      success: false,
      error,
    },
    { status }
  );
}

function validateProjectFilePath(filePath: string) {
  if (typeof filePath !== "string") {
    throw new Error("Generated project contains an invalid file path");
  }

  const trimmed = filePath.trim();

  if (!trimmed) {
    throw new Error("Generated project contains an empty file path");
  }

  if (
    trimmed.includes("..") ||
    trimmed.startsWith("/") ||
    trimmed.startsWith("\\") ||
    /^[a-zA-Z]:[\\/]/.test(trimmed) ||
    trimmed.includes("\\")
  ) {
    throw new Error("Generated project contains a dangerous file path");
  }
}

function validateGeneratedProject(payload: unknown): GeneratedProject {
  if (!payload || typeof payload !== "object") {
    throw new Error("Project payload must be an object");
  }

  const project = payload as Record<string, unknown>;

  if (typeof project.name !== "string" || !project.name.trim()) {
    throw new Error("Project name is required");
  }
  if (project.name.trim().length > MAX_PROJECT_NAME_LENGTH) {
    throw new Error("Project name is too long");
  }

  if (project.framework !== "nextjs") {
    throw new Error("Only nextjs projects are supported");
  }

  if (!Array.isArray(project.files)) {
    throw new Error("Project files must be an array");
  }
  if (project.files.length > MAX_PROJECT_FILES) {
    throw new Error(`Project has too many files (max ${MAX_PROJECT_FILES})`);
  }

  const files = project.files.map((file, index) => {
    if (!file || typeof file !== "object") {
      throw new Error(`File at index ${index} is invalid`);
    }

    const candidate = file as Record<string, unknown>;

    if (
      typeof candidate.path !== "string" ||
      typeof candidate.content !== "string" ||
      typeof candidate.language !== "string"
    ) {
      throw new Error(`File at index ${index} is missing required fields`);
    }

    validateProjectFilePath(candidate.path);
    if (candidate.path.trim().length > MAX_PROJECT_FILE_PATH_LENGTH) {
      throw new Error(`File at index ${index} has a path that is too long`);
    }
    if (candidate.language.trim().length > MAX_PROJECT_FILE_LANGUAGE_LENGTH) {
      throw new Error(`File at index ${index} has a language that is too long`);
    }
    if (candidate.content.length > MAX_PROJECT_FILE_CONTENT_LENGTH) {
      throw new Error(`File at index ${index} is too large`);
    }

    return {
      path: candidate.path.trim(),
      content: candidate.content,
      language: candidate.language.trim(),
    };
  });

  const totalContentLength = files.reduce(
    (sum, file) => sum + file.content.length,
    0
  );
  if (totalContentLength > MAX_PROJECT_TOTAL_CONTENT_LENGTH) {
    throw new Error("Project content is too large");
  }

  return {
    name: project.name.trim(),
    framework: "nextjs",
    files,
  };
}

export async function POST(req: Request) {
  const limited = await enforceRateLimit(req, "agent", 15, 60_000);
  if (limited) return limited;

  // Fail-closed auth wall: no valid session, no agent run.
  const authed = await requireAuthedServerContext(req);
  if (authed instanceof Response) return authed;

  try {
    const body = (await req.json()) as Record<string, unknown>;

    if (!body || typeof body !== "object") {
      return jsonError("Request body is required", 400);
    }

    if (typeof body.prompt !== "string" || !body.prompt.trim()) {
      return jsonError("Prompt is required", 400);
    }
    if (body.prompt.trim().length > MAX_PROMPT_LENGTH) {
      return jsonError("Prompt is too long", 400);
    }

    if (!body.project || typeof body.project !== "object") {
      return jsonError("Project payload is required", 400);
    }

    const project = validateGeneratedProject(body.project);

    if (!VALID_FRAMEWORKS.has(project.framework)) {
      return jsonError("Unsupported project framework", 400);
    }

    // BYOK: the caller's own key when they asked for it and one is
    // stored, else the shared server key (see /api/chat for the same
    // pattern). The key never leaves this route.
    const resolvedKey = await resolveCallerApiKey(req, {
      useOwnKey: body.useOwnKey === true,
      sharedKey: process.env.GEMINI_API_KEY,
      verifiedUserId: authed.userId,
    });
    if (!resolvedKey.key) {
      return jsonError("Gemini API key is not configured.", 500);
    }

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
    flushUsageInBackground(req);

    const response = await runAgentService({
      prompt: body.prompt.trim(),
      project,
      apiKey: resolvedKey.key,
    });

    if (!response.success) {
      const errorText = response.error || response.message || "Agent failed";
      // Quota/availability failures are transient server problems, not
      // bad requests — report them as 503 so clients retry instead of
      // telling the user their request was wrong.
      const status = /quota|busy right now|currently unavailable/i.test(errorText)
        ? 503
        : 400;
      return NextResponse.json(
        {
          success: false,
          error: errorText,
        },
        { status }
      );
    }

    return NextResponse.json({
      success: true,
      message: response.message,
      project: response.project,
      toolCalls: response.toolCalls,
    });
  } catch (error) {
    // P2-31: never return the upstream error text — log it
    // server-side and answer with a generic message.
    console.error("[ANVIX AGENT] Request failed:", error);
    return jsonError("Agent request failed. Please try again.", 400);
  }
}
