import { NextResponse } from "next/server";

import { enforceRateLimit } from "@/lib/rate-limit";
import { nextRunForCron } from "@/lib/scheduled-tasks/cron.ts";
import { validateTaskInput, MAX_SCHEDULED_TASKS_PER_USER } from "@/lib/scheduled-tasks/validate-task.ts";
import {
  getAuthedCaller,
  type AuthedCaller,
} from "@/lib/supabase/server-user.ts";
import { taskRowToTask, type ScheduledTaskRow } from "../route.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function taskError(status: number, message: string): NextResponse {
  return NextResponse.json({ error: message }, { status });
}

type RouteContext = { params: Promise<{ id: string }> };

async function loadOwnTask(
  caller: AuthedCaller,
  id: string
): Promise<ScheduledTaskRow | null> {
  const { data, error } = await caller.client
    .from("scheduled_tasks")
    .select("*")
    .eq("user_id", caller.userId)
    .eq("id", id)
    .maybeSingle();
  if (error || !data) return null;
  return data as ScheduledTaskRow;
}

/** PATCH /api/tasks/[id] — rename, re-prompt, reschedule, pause/resume. */
export async function PATCH(request: Request, context: RouteContext) {
  const limited = await enforceRateLimit(request, "tasks", 10, 60_000);
  if (limited) return limited;

  const caller = await getAuthedCaller(request);
  if (!caller) {
    return taskError(401, "Sign in to manage scheduled tasks.");
  }
  const { id } = await context.params;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return taskError(400, "Send a JSON body with the fields to change.");
  }
  const record = (body ?? {}) as Record<string, unknown>;

  const stored = await loadOwnTask(caller, id);
  if (!stored) {
    return taskError(404, "That task does not exist.");
  }

  // Merge a schedule change over the stored row first, so validation
  // always sees cron + timezone together (see validate-task.ts).
  const mergedSchedule = {
    ...(record.cron !== undefined || record.timezone !== undefined
      ? {
          cron:
            typeof record.cron === "string" ? record.cron : stored.cron,
          timezone:
            typeof record.timezone === "string"
              ? record.timezone
              : stored.timezone,
        }
      : {}),
  };
  const validated = validateTaskInput(
    { ...record, ...mergedSchedule },
    new Date(),
    true
  );
  if (!validated.ok) return taskError(400, validated.error);
  const input = validated.input;

  // Resuming counts against the active cap, like creating a task.
  if (record.is_active === true && stored.is_active === false) {
    const { data: active, error: countError } = await caller.client
      .from("scheduled_tasks")
      .select("id")
      .eq("user_id", caller.userId)
      .eq("is_active", true);
    if (countError) {
      console.error("Scheduled tasks cap check failed:", countError);
      return taskError(500, "Could not update the task. Try again.");
    }
    if ((active?.length ?? 0) >= MAX_SCHEDULED_TASKS_PER_USER) {
      return taskError(
        400,
        `You can have ${MAX_SCHEDULED_TASKS_PER_USER} active scheduled tasks. Pause or delete one first.`
      );
    }
  }

  const updates: Record<string, unknown> = {};
  if (input.name !== undefined) updates.name = input.name;
  if (input.prompt !== undefined) updates.prompt = input.prompt;
  if (input.channel !== undefined) updates.channel = input.channel;
  if (input.cron !== undefined) updates.cron = input.cron;
  if (input.timezone !== undefined) updates.timezone = input.timezone;
  if (input.nextRunAt !== undefined) updates.next_run_at = input.nextRunAt;

  // Pause / resume. Resuming recomputes the next run from now so a
  // task paused for a month does not fire a stale backlog.
  if (typeof record.is_active === "boolean") {
    updates.is_active = record.is_active;
    if (
      record.is_active === true &&
      stored.is_active === false &&
      input.nextRunAt === undefined
    ) {
      const next = nextRunForCron(stored.cron, new Date(), stored.timezone);
      if (!next.ok) return taskError(400, next.error);
      updates.next_run_at = next.nextRunAt;
    }
  }

  if (Object.keys(updates).length === 0) {
    return NextResponse.json({ task: taskRowToTask(stored) });
  }

  const { data, error } = await caller.client
    .from("scheduled_tasks")
    .update({ ...updates, updated_at: new Date().toISOString() })
    .eq("user_id", caller.userId)
    .eq("id", id)
    .select("*")
    .single();

  if (error || !data) {
    console.error("Scheduled task update failed:", error);
    return taskError(500, "Could not update the task. Try again.");
  }

  return NextResponse.json({ task: taskRowToTask(data as ScheduledTaskRow) });
}

/** DELETE /api/tasks/[id] — delete a task. */
export async function DELETE(request: Request, context: RouteContext) {
  const limited = await enforceRateLimit(request, "tasks", 10, 60_000);
  if (limited) return limited;

  const caller = await getAuthedCaller(request);
  if (!caller) {
    return taskError(401, "Sign in to manage scheduled tasks.");
  }
  const { id } = await context.params;

  const stored = await loadOwnTask(caller, id);
  if (!stored) {
    return taskError(404, "That task does not exist.");
  }

  const { error } = await caller.client
    .from("scheduled_tasks")
    .delete()
    .eq("user_id", caller.userId)
    .eq("id", id);

  if (error) {
    console.error("Scheduled task delete failed:", error);
    return taskError(500, "Could not delete the task. Try again.");
  }

  return NextResponse.json({ deleted: true });
}
