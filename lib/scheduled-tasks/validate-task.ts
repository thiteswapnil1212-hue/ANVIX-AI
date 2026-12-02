/**
 * Scheduled tasks — request validation (pure, shared by the POST and
 * PATCH routes so both enforce the same rules).
 *
 * Limits (v1, stated in the UI): 3 active tasks per user, prompt
 * ≤ 2000 chars, name 1–80 chars. A run is one Flash-Lite call, so the
 * cap bounds shared-quota burn per user.
 */

import {
  isSupportedTaskTimezone,
  nextRunForCron,
  type SupportedTaskTimezone,
} from "./cron.ts";

export const MAX_SCHEDULED_TASKS_PER_USER = 3;
export const MAX_TASK_NAME_LENGTH = 80;
export const MAX_TASK_PROMPT_LENGTH = 2000;

export const TASK_CHANNELS = ["in_app", "telegram", "push"] as const;
export type TaskChannel = (typeof TASK_CHANNELS)[number];

export function isTaskChannel(value: unknown): value is TaskChannel {
  return (
    typeof value === "string" &&
    (TASK_CHANNELS as readonly string[]).includes(value)
  );
}

export interface ValidatedTaskInput {
  name: string;
  prompt: string;
  cron: string;
  timezone: SupportedTaskTimezone;
  channel: TaskChannel;
  /** Next run after `now`, computed server-side — never trusted from the client. */
  nextRunAt: string;
}

function readString(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

/**
 * Validate a create-task body. Partial updates pass `partial: true`
 * and only the supplied fields are validated (missing fields are
 * returned as `undefined` so the route can merge them over the
 * stored row). Returns the validated fields, or the first human
 * error. `now` is injected for the next-run computation (tests pass
 * a fixed date).
 */
export function validateTaskInput(
  body: unknown,
  now: Date,
  partial = false
):
  | { ok: true; input: Partial<ValidatedTaskInput> }
  | { ok: false; error: string } {
  if (!body || typeof body !== "object") {
    return { ok: false, error: "Send a JSON body with name, prompt and cron." };
  }
  const record = body as Record<string, unknown>;
  const input: Partial<ValidatedTaskInput> = {};

  if (record.name !== undefined || !partial) {
    const name = readString(record.name)?.trim() ?? "";
    if (!name) return { ok: false, error: "Give the task a name." };
    if (name.length > MAX_TASK_NAME_LENGTH) {
      return {
        ok: false,
        error: `Name must be ${MAX_TASK_NAME_LENGTH} characters or fewer.`,
      };
    }
    input.name = name;
  }

  if (record.prompt !== undefined || !partial) {
    const prompt = readString(record.prompt)?.trim() ?? "";
    if (!prompt) return { ok: false, error: "Give the task a prompt to run." };
    if (prompt.length > MAX_TASK_PROMPT_LENGTH) {
      return {
        ok: false,
        error: `Prompt must be ${MAX_TASK_PROMPT_LENGTH} characters or fewer.`,
      };
    }
    input.prompt = prompt;
  }

  if (record.channel !== undefined || !partial) {
    if (!isTaskChannel(record.channel)) {
      return {
        ok: false,
        error: "Channel must be in_app, telegram or push.",
      };
    }
    input.channel = record.channel;
  }

  // Cron + timezone are validated together: the next run depends on both.
  // The route merges a partial schedule change over the stored row
  // first, so this function always sees both together when either
  // changes; a lone cron/timezone in a partial update is an error.
  if (
    record.cron !== undefined ||
    record.timezone !== undefined ||
    !partial
  ) {
    const timezone =
      record.timezone ?? (partial ? undefined : "Asia/Kolkata");
    if (timezone === undefined) {
      return {
        ok: false,
        error: "Pass cron and timezone together when changing the schedule.",
      };
    }
    if (!isSupportedTaskTimezone(timezone)) {
      return {
        ok: false,
        error: "Timezone must be Asia/Kolkata or UTC for now.",
      };
    }
    // For a partial update that changes only the timezone, the route
    // merges the stored cron first and passes the merged expression
    // here — this function never sees a half-merged schedule.
    const cron = readString(record.cron) ?? "";
    const next = nextRunForCron(cron, now, timezone);
    if (!next.ok) return { ok: false, error: next.error };
    input.timezone = timezone;
    input.cron = cron.trim();
    input.nextRunAt = next.nextRunAt;
  }

  return { ok: true, input };
}
