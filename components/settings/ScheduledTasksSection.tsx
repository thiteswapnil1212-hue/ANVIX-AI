"use client";

import { useCallback, useEffect, useState } from "react";
import { BellRing, Pause, Play, Plus, Trash2 } from "lucide-react";
import { useAuth } from "@/components/auth/AuthProvider";
import { getAuthHeaders } from "@/lib/api/auth-headers";
import { EmptyStateArt } from "@/components/settings/SettingsArt";

interface ScheduledTask {
  id: string;
  name: string;
  prompt: string;
  cron: string;
  timezone: string;
  channel: string;
  nextRunAt: string | null;
  lastRunAt: string | null;
  isActive: boolean;
  createdAt: string;
}

const CRON_PRESETS = [
  { label: "Daily 9:00 AM", cron: "0 9 * * *" },
  { label: "Daily 6:00 PM", cron: "0 18 * * *" },
  { label: "Weekdays 9:00 AM", cron: "0 9 * * 1-5" },
  { label: "Every Monday 9:00 AM", cron: "0 9 * * 1" },
  { label: "Every hour", cron: "0 * * * *" },
] as const;

/**
 * Scheduled-tasks settings card.
 *
 * Lists the user's tasks, creates new ones (max 3 active), pauses /
 * resumes / deletes. All calls go through /api/tasks with the
 * session's Bearer token (getAuthHeaders), same shape as
 * TelegramSettings / PushSettings.
 *
 * Honest limit, stated in the UI: tasks only RUN when the external
 * scheduler is connected (CRON_SECRET + cron-job.org/QStash hitting
 * POST /api/tasks/run every minute — his Vercel-env step). Until
 * then tasks can be created but never fire; the card says so instead
 * of pretending the schedule is live.
 */
export default function ScheduledTasksSection() {
  const { user, loading: authLoading } = useAuth();
  const [loading, setLoading] = useState(true);
  const [tasks, setTasks] = useState<ScheduledTask[]>([]);
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const [formOpen, setFormOpen] = useState(false);
  const [name, setName] = useState("");
  const [prompt, setPrompt] = useState("");
  const [cron, setCron] = useState("0 9 * * *");
  const [channel, setChannel] = useState("in_app");

  const loadTasks = useCallback(async () => {
    try {
      const headers = await getAuthHeaders();
      const response = await fetch("/api/tasks", { headers });
      const data = (await response.json()) as {
        tasks?: ScheduledTask[];
        error?: string;
      };
      if (!response.ok) {
        setStatus(data.error ?? "Could not load scheduled tasks.");
        return;
      }
      setTasks(data.tasks ?? []);
    } catch {
      setStatus("Could not load scheduled tasks.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!user) return;
    // Inline async callback (same shape as TelegramSettings): the
    // fetch's setState calls happen in the callback, not in the
    // effect body itself.
    void (async () => {
      await loadTasks();
    })();
  }, [user, loadTasks]);

  const createTask = async () => {
    setBusy(true);
    setStatus("");
    try {
      const headers = await getAuthHeaders();
      const response = await fetch("/api/tasks", {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({ name, prompt, cron, channel }),
      });
      const data = (await response.json()) as {
        task?: ScheduledTask;
        error?: string;
      };
      if (!response.ok || !data.task) {
        setStatus(data.error ?? "Could not create the task.");
        return;
      }
      setTasks((prev) => [data.task as ScheduledTask, ...prev]);
      setName("");
      setPrompt("");
      setCron("0 9 * * *");
      setFormOpen(false);
    } catch {
      setStatus("Could not create the task.");
    } finally {
      setBusy(false);
    }
  };

  const setActive = async (task: ScheduledTask, isActive: boolean) => {
    setBusy(true);
    setStatus("");
    try {
      const headers = await getAuthHeaders();
      const response = await fetch(`/api/tasks/${task.id}`, {
        method: "PATCH",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({ is_active: isActive }),
      });
      const data = (await response.json()) as {
        task?: ScheduledTask;
        error?: string;
      };
      if (!response.ok || !data.task) {
        setStatus(data.error ?? "Could not update the task.");
        return;
      }
      setTasks((prev) =>
        prev.map((t) => (t.id === task.id ? (data.task as ScheduledTask) : t))
      );
    } catch {
      setStatus("Could not update the task.");
    } finally {
      setBusy(false);
    }
  };

  const deleteTask = async (task: ScheduledTask) => {
    setBusy(true);
    setStatus("");
    try {
      const headers = await getAuthHeaders();
      const response = await fetch(`/api/tasks/${task.id}`, {
        method: "DELETE",
        headers,
      });
      const data = (await response.json()) as { error?: string };
      if (!response.ok) {
        setStatus(data.error ?? "Could not delete the task.");
        return;
      }
      setTasks((prev) => prev.filter((t) => t.id !== task.id));
    } catch {
      setStatus("Could not delete the task.");
    } finally {
      setBusy(false);
    }
  };

  if (authLoading) {
    return (
      <p className="text-sm leading-6 text-zinc-400">
        Loading scheduled tasks…
      </p>
    );
  }

  if (!user) {
    return (
      <p className="text-sm leading-6 text-zinc-400">
        Sign in to schedule tasks.
      </p>
    );
  }

  if (loading) {
    return (
      <p className="text-sm leading-6 text-zinc-400">
        Loading scheduled tasks…
      </p>
    );
  }

  const formatRun = (iso: string | null) =>
    iso
      ? new Date(iso).toLocaleString(undefined, {
          month: "short",
          day: "numeric",
          hour: "2-digit",
          minute: "2-digit",
        })
      : "—";

  return (
    <div className="space-y-4">
      <p className="text-sm leading-6 text-zinc-400">
        Run a prompt on a schedule — a morning digest, a daily reminder,
        a weekly summary. Results land as a new chat, on Telegram, or as
        a push notification. Runs need the scheduler connected
        (CRON_SECRET + an external trigger); until then tasks are saved
        but do not run.
      </p>

      {tasks.length === 0 ? (
        <>
          <EmptyStateArt kind="tasks" />
          <p className="text-sm text-zinc-500">No scheduled tasks yet.</p>
        </>
      ) : (
        <ul className="space-y-3">
          {tasks.map((task) => (
            <li
              key={task.id}
              className="rounded-xl border border-white/[0.07] bg-[#0D0D0D] p-4"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-zinc-100">
                    {task.name}
                    {!task.isActive && (
                      <span className="ml-2 text-xs text-zinc-500">
                        (paused)
                      </span>
                    )}
                  </p>
                  <p className="mt-1 truncate text-xs text-zinc-500">
                    {task.prompt}
                  </p>
                  <p className="mt-1 text-xs text-zinc-500">
                    {task.cron} · {task.timezone} ·{" "}
                    {task.channel === "in_app"
                      ? "in-app chat"
                      : task.channel}
                    {" · "}next: {formatRun(task.nextRunAt)}
                    {task.lastRunAt
                      ? ` · last: ${formatRun(task.lastRunAt)}`
                      : ""}
                  </p>
                </div>
                <div className="flex shrink-0 gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void setActive(task, !task.isActive)}
                    aria-label={task.isActive ? "Pause task" : "Resume task"}
                    className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-white/[0.1] text-zinc-300 transition hover:border-white/[0.2] hover:text-white disabled:opacity-50"
                  >
                    {task.isActive ? (
                      <Pause className="h-4 w-4" />
                    ) : (
                      <Play className="h-4 w-4" />
                    )}
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void deleteTask(task)}
                    aria-label="Delete task"
                    className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-red-500/30 text-red-300 transition hover:border-red-500/50 hover:text-red-200 disabled:opacity-50"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}

      {formOpen ? (
        <div className="space-y-3 rounded-xl border border-white/[0.07] bg-[#0D0D0D] p-4">
          <label className="block">
            <span className="text-[10px] font-semibold uppercase tracking-[0.18em] text-zinc-500">
              Name
            </span>
            <input
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="Morning digest"
              maxLength={80}
              className="mt-2 h-10 w-full rounded-lg border border-white/[0.08] bg-[#111113] px-3 text-sm text-zinc-100 outline-none placeholder:text-zinc-600 focus:border-[#D4AF37]/40"
            />
          </label>
          <label className="block">
            <span className="text-[10px] font-semibold uppercase tracking-[0.18em] text-zinc-500">
              Prompt to run
            </span>
            <textarea
              value={prompt}
              onChange={(event) => setPrompt(event.target.value)}
              placeholder="Summarise today's top tech news in 5 bullets."
              maxLength={2000}
              rows={3}
              className="mt-2 w-full resize-y rounded-lg border border-white/[0.08] bg-[#111113] px-3 py-2 text-sm text-zinc-100 outline-none placeholder:text-zinc-600 focus:border-[#D4AF37]/40"
            />
          </label>
          <div className="flex flex-wrap gap-2">
            {CRON_PRESETS.map((preset) => (
              <button
                key={preset.label}
                type="button"
                onClick={() => setCron(preset.cron)}
                className={`rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                  cron === preset.cron
                    ? "border-[#D4AF37]/50 text-[#E9C96B]"
                    : "border-white/[0.1] text-zinc-400 hover:text-zinc-200"
                }`}
              >
                {preset.label}
              </button>
            ))}
          </div>
          <label className="block">
            <span className="text-[10px] font-semibold uppercase tracking-[0.18em] text-zinc-500">
              Schedule (cron: minute hour day month weekday)
            </span>
            <input
              value={cron}
              onChange={(event) => setCron(event.target.value)}
              placeholder="0 9 * * *"
              className="mt-2 h-10 w-full rounded-lg border border-white/[0.08] bg-[#111113] px-3 font-mono text-sm text-zinc-100 outline-none placeholder:text-zinc-600 focus:border-[#D4AF37]/40"
            />
          </label>
          <label className="block">
            <span className="text-[10px] font-semibold uppercase tracking-[0.18em] text-zinc-500">
              Deliver by
            </span>
            <select
              value={channel}
              onChange={(event) => setChannel(event.target.value)}
              className="mt-2 h-10 w-full rounded-lg border border-white/[0.08] bg-[#111113] px-3 text-sm text-zinc-100 outline-none focus:border-[#D4AF37]/40"
            >
              <option value="in_app">In-app chat</option>
              <option value="telegram">Telegram (needs linking)</option>
              <option value="push">Push notification (needs enabling)</option>
            </select>
          </label>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={busy || !name.trim() || !prompt.trim()}
              onClick={() => void createTask()}
              className="inline-flex h-10 items-center rounded-lg bg-[#D4AF37] px-4 text-xs font-semibold text-black transition hover:bg-[#E2C259] disabled:opacity-50"
            >
              Create task
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => setFormOpen(false)}
              className="inline-flex h-10 items-center rounded-lg border border-white/[0.1] px-4 text-xs font-medium text-zinc-300 transition hover:text-white disabled:opacity-50"
            >
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <button
          type="button"
          disabled={busy || tasks.filter((t) => t.isActive).length >= 3}
          onClick={() => setFormOpen(true)}
          className="inline-flex h-10 items-center gap-2 rounded-lg border border-white/[0.1] px-4 text-xs font-medium text-zinc-200 transition hover:border-[#D4AF37]/40 hover:text-white disabled:opacity-50"
        >
          <Plus className="h-4 w-4" />
          New scheduled task
        </button>
      )}

      {tasks.filter((t) => t.isActive).length >= 3 && (
        <p className="text-xs text-zinc-500">
          3 active tasks is the limit — pause or delete one to add another.
        </p>
      )}

      {status && <p className="text-xs text-zinc-500">{status}</p>}

      <p className="flex items-center gap-2 text-xs text-zinc-600">
        <BellRing className="h-3.5 w-3.5" />
        Each run is one short answer (Flash-Lite). No agent loop runs on
        a schedule.
      </p>
    </div>
  );
}
