import { NextResponse } from "next/server";

import { enforceRateLimit } from "@/lib/rate-limit";
import {
  MAX_SCHEDULED_TASKS_PER_USER,
  validateTaskInput,
} from "@/lib/scheduled-tasks/validate-task.ts";
import { getAuthedCaller } from "@/lib/supabase/server-user.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function taskError(status: number, message: string): NextResponse {
  return NextResponse.json({ error: message }, { status });
}

export interface ScheduledTaskRow {
  id: string;
  user_id: string;
  name: string;
  prompt: string;
  cron: string;
  timezone: string;
  channel: string;
  next_run_at: string | null;
  last_run_at: string | null;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export function taskRowToTask(row: ScheduledTaskRow) {
  return {
    id: row.id,
    name: row.name,
    prompt: row.prompt,
    cron: row.cron,
    timezone: row.timezone,
    channel: row.channel,
    nextRunAt: row.next_run_at,
    lastRunAt: row.last_run_at,
    isActive: row.is_active,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/** GET /api/tasks — the caller's scheduled tasks, newest first. */
export async function GET(request: Request) {
  // Audit 2026-12-31 M5: authed GET had no rate limiter (DB
  // hammering by a signed-in caller). 30/min matches other status
  // reads and runs before auth so the IP bucket absorbs floods.
  const limited = await enforceRateLimit(request, "tasks-list", 30, 60_000);
  if (limited) return limited;

  const caller = await getAuthedCaller(request);
  if (!caller) {
    return taskError(401, "Sign in to manage scheduled tasks.");
  }

  const { data, error } = await caller.client
    .from("scheduled_tasks")
    .select("*")
    .eq("user_id", caller.userId)
    .order("created_at", { ascending: false });

  if (error) {
    console.error("Scheduled tasks list failed:", error);
    return taskError(500, "Could not load scheduled tasks.");
  }

  return NextResponse.json({
    tasks: ((data ?? []) as ScheduledTaskRow[]).map(taskRowToTask),
  });
}

/** POST /api/tasks — create a task. Cap: 3 active tasks per user. */
export async function POST(request: Request) {
  const limited = await enforceRateLimit(request, "tasks", 10, 60_000);
  if (limited) return limited;

  const caller = await getAuthedCaller(request);
  if (!caller) {
    return taskError(401, "Sign in to manage scheduled tasks.");
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return taskError(400, "Send a JSON body with name, prompt and cron.");
  }

  const validated = validateTaskInput(body, new Date());
  if (!validated.ok) return taskError(400, validated.error);
  const input = validated.input;

  // Active-task cap: count before insert (a race can overshoot by one;
  // the runner caps its own batch, so an extra row is harmless).
  const { data: active, error: countError } = await caller.client
    .from("scheduled_tasks")
    .select("id")
    .eq("user_id", caller.userId)
    .eq("is_active", true);

  if (countError) {
    console.error("Scheduled tasks cap check failed:", countError);
    return taskError(500, "Could not create the task. Try again.");
  }
  if ((active?.length ?? 0) >= MAX_SCHEDULED_TASKS_PER_USER) {
    return taskError(
      400,
      `You can have ${MAX_SCHEDULED_TASKS_PER_USER} active scheduled tasks. Pause or delete one first.`
    );
  }

  const { data, error } = await caller.client
    .from("scheduled_tasks")
    .insert({
      user_id: caller.userId,
      name: input.name,
      prompt: input.prompt,
      cron: input.cron,
      timezone: input.timezone,
      channel: input.channel,
      next_run_at: input.nextRunAt,
    })
    .select("*")
    .single();

  if (error || !data) {
    console.error("Scheduled task create failed:", error);
    return taskError(500, "Could not create the task. Try again.");
  }

  return NextResponse.json(
    { task: taskRowToTask(data as ScheduledTaskRow) },
    { status: 201 }
  );
}
