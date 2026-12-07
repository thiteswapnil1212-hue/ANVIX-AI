import { timingSafeEqual } from "node:crypto";

import { NextResponse } from "next/server";

import { generateShortText } from "@/lib/gemini/generate-text.ts";
import { sendPushToUser } from "@/lib/notify/web-push.ts";
import { sendTelegramToUser } from "@/lib/notify/telegram.ts";
import { nextRunForCron } from "@/lib/scheduled-tasks/cron.ts";
import { getServiceClient } from "@/lib/supabase/server-user.ts";
import { enforceRateLimit } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * POST /api/tasks/run — run every due scheduled task.
 *
 * Called by an EXTERNAL scheduler (cron-job.org / QStash, free) once
 * a minute with header `x-cron-secret: <CRON_SECRET>`. There is no
 * Vercel Cron config in this repo. The secret is HIS Vercel-env step;
 * without it this route answers 503 and runs nothing (fail closed).
 *
 * The caller is never trusted for a user id: the route reads due rows
 * with the service role and runs each task as its stored user. One
 * task failing never aborts the batch. A task is claimed (its
 * next_run_at advanced) BEFORE it runs, so a retried invocation
 * cannot double-run it. In-app results land as a new conversation
 * titled `Task: <name>` with the prompt + the answer. A failed run
 * lands the same way as a failure notice through the task's own
 * channel (in-app fallback) — a failure is never only logged (A-P1-6).
 * If a result's message insert fails, the conversation row is deleted
 * again, so no orphan `Task: <name>` row survives.
 */

const MAX_TASKS_PER_RUN = 10;

function isAuthorized(request: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const provided = request.headers.get("x-cron-secret") ?? "";
  const a = Buffer.from(provided);
  const b = Buffer.from(secret);
  if (a.length !== b.length) return false;
  try {
    return timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

interface DueTask {
  id: string;
  user_id: string;
  name: string;
  prompt: string;
  cron: string;
  timezone: string;
  channel: string;
  next_run_at: string | null;
}

async function deliverInApp(
  service: NonNullable<ReturnType<typeof getServiceClient>>,
  task: DueTask,
  answer: string
): Promise<void> {
  const title = `Task: ${task.name}`;
  const preview = answer.slice(0, 200);
  const { data: conversation, error: convError } = await service
    .from("conversations")
    .insert({
      user_id: task.user_id,
      title,
      preview,
    })
    .select("id")
    .single();
  if (convError || !conversation) {
    throw new Error(
      `Could not create the result chat: ${convError?.message ?? "unknown"}`
    );
  }
  const { error: msgError } = await service.from("messages").insert([
    {
      conversation_id: conversation.id,
      user_id: task.user_id,
      role: "user",
      content: task.prompt,
    },
    {
      conversation_id: conversation.id,
      user_id: task.user_id,
      role: "assistant",
      content: answer,
    },
  ]);
  if (msgError) {
    // A-P1-6 (2026-12-07, audit: orphan "Task:" conversation): the
    // conversation row was already inserted above — delete it so a
    // failed message insert does not leave a "Task: <name>" row with a
    // preview but no messages behind. Best-effort: the original
    // insert error is what the caller sees either way.
    await service.from("conversations").delete().eq("id", conversation.id);
    throw new Error(`Could not save the result messages: ${msgError.message}`);
  }
}

/**
 * Tell the task owner a run failed, through the task's own channel.
 * Never throws: a notice that cannot be delivered must not break the
 * batch loop — it is retried in-app instead, and if even that fails
 * the failure is only logged.
 */
async function deliverFailureNotice(
  service: NonNullable<ReturnType<typeof getServiceClient>>,
  task: DueTask,
  message: string
): Promise<void> {
  // A-P1-6 (2026-12-07, audit: a failed run was only logged — the
  // external scheduler discards this route's response, so the owner
  // never learned a task missed its cycle). The notice goes through
  // the task's own channel; if that channel cannot deliver (a revoked
  // Telegram link, no push subscription), it falls back to in-app,
  // where the owner will see it.
  const notice =
    `The scheduled task "${task.name}" failed on this run: ${message}. ` +
    "It will run again at its next scheduled time.";
  try {
    if (task.channel === "telegram") {
      const sent = await sendTelegramToUser(
        service,
        task.user_id,
        `${task.name}\n\n${notice}`
      );
      if (sent.ok) return;
    } else if (task.channel === "push") {
      const result = await sendPushToUser(service, task.user_id, {
        title: `ANVIX — ${task.name} failed`,
        body: notice.slice(0, 500),
        url: "/chat",
        tag: `task-${task.id}-failed`,
      });
      if (result.sent > 0) return;
    } else {
      await deliverInApp(service, task, notice);
      return;
    }
  } catch (noticeError) {
    console.error(
      `Scheduled task ${task.id} failure notice via ${task.channel} failed:`,
      noticeError
    );
  }
  // Fallback: the configured channel could not deliver — leave the
  // notice in-app instead of dropping it.
  try {
    await deliverInApp(service, task, notice);
  } catch (fallbackError) {
    console.error(
      `Scheduled task ${task.id} failure notice also failed in-app:`,
      fallbackError
    );
  }
}

export async function POST(request: Request) {
  // A-P2-15 (2026-12-07, audit: secret-gated route with no
  // brute-force throttle): generous 60/min per IP, applied BEFORE
  // the secret comparison so secret guessing is bounded at line
  // rate. 60/min is far above the legitimate caller — the external
  // scheduler calls once a minute — and a 429 here costs nothing:
  // the scheduler retries next minute and due tasks stay due.
  const limited = await enforceRateLimit(request, "tasks-run", 60, 60_000);
  if (limited) return limited;

  if (!isAuthorized(request)) {
    // 503, not 401: without CRON_SECRET configured the runner is not
    // set up at all, and a wrong secret must not reveal whether the
    // route exists for a different reason.
    return NextResponse.json(
      { error: "Scheduled task runner is not configured." },
      { status: 503 }
    );
  }

  const service = getServiceClient();
  if (!service) {
    return NextResponse.json(
      { error: "Supabase service role is not configured." },
      { status: 503 }
    );
  }

  const now = new Date();
  const { data: due, error } = await service
    .from("scheduled_tasks")
    .select("id, user_id, name, prompt, cron, timezone, channel, next_run_at")
    .eq("is_active", true)
    .lte("next_run_at", now.toISOString())
    .order("next_run_at", { ascending: true })
    .limit(MAX_TASKS_PER_RUN);

  if (error) {
    console.error("Scheduled task runner list failed:", error);
    return NextResponse.json(
      { error: "Could not load due tasks." },
      { status: 500 }
    );
  }

  const results: Array<{
    id: string;
    ok: boolean;
    error?: string;
  }> = [];

  for (const task of (due ?? []) as DueTask[]) {
    // Claim first: advance next_run_at before running, so a retry
    // cannot double-run this task.
    //
    // A-P2-14: if nextRunForCron fails, NEVER write null to
    // next_run_at — a null next run never satisfies the due query
    // (.lte("next_run_at", now)), so the task would be parked
    // forever with no error recorded. Leave next_run_at untouched
    // so the task is due again next minute, and log the failure.
    const next = nextRunForCron(task.cron, now, task.timezone);
    if (next.ok) {
      await service
        .from("scheduled_tasks")
        .update({
          next_run_at: next.nextRunAt,
          updated_at: now.toISOString(),
        })
        .eq("id", task.id);
    } else {
      console.error(
        `Scheduled task ${task.id}: could not compute next run for cron "${task.cron}" (${task.timezone}): ${next.error}; leaving next_run_at untouched.`
      );
    }

    try {
      const answer = await generateShortText(
        process.env.GEMINI_API_KEY,
        task.prompt,
        {
          systemInstruction:
            "You are ANVIX AI answering a scheduled task. Answer the prompt directly and concisely.",
        }
      );

      if (task.channel === "telegram") {
        const sent = await sendTelegramToUser(
          service,
          task.user_id,
          `${task.name}\n\n${answer}`
        );
        if (!sent.ok) throw new Error(sent.error);
      } else if (task.channel === "push") {
        await sendPushToUser(service, task.user_id, {
          title: `ANVIX — ${task.name}`,
          body: answer.slice(0, 500),
          url: "/chat",
          tag: `task-${task.id}`,
        });
      } else {
        await deliverInApp(service, task, answer);
      }

      await service
        .from("scheduled_tasks")
        .update({ last_run_at: now.toISOString() })
        .eq("id", task.id);
      results.push({ id: task.id, ok: true });
    } catch (runError) {
      const message =
        runError instanceof Error ? runError.message : "Task run failed.";
      console.error(`Scheduled task ${task.id} failed:`, runError);
      // last_run_at still advances: the run was attempted, and the
      // next run is already claimed forward — a failing task must not
      // retry every minute forever.
      await service
        .from("scheduled_tasks")
        .update({ last_run_at: now.toISOString() })
        .eq("id", task.id);
      // A-P1-6: the run failed — tell the owner through the task's own
      // channel (in-app fallback) instead of only logging. The
      // external scheduler discards this route's response, so logging
      // alone never reaches them. The notice never throws.
      await deliverFailureNotice(service, task, message);
      results.push({ id: task.id, ok: false, error: message });
    }
  }

  return NextResponse.json({ ran: results.length, results });
}
