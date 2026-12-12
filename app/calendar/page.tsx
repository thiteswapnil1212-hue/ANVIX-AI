"use client";

import { useCallback, useEffect, useState } from "react";
import AppShell from "@/components/layout/AppShell";
import AuthGate from "@/components/auth/AuthGate";
import { useAuth } from "@/components/auth/AuthProvider";
import { getAuthHeaders } from "@/lib/api/auth-headers";
import {
  Calendar as CalendarIcon,
  CalendarPlus,
  Link2,
  LogOut,
  MessageSquareText,
  RefreshCw,
} from "lucide-react";

interface CalendarEventView {
  id: string;
  summary: string;
  description: string | null;
  location: string | null;
  start: { dateTime: string | null; date: string | null };
  end: { dateTime: string | null; date: string | null };
  htmlLink: string | null;
}

interface StatusResponse {
  configured: boolean;
  connected: boolean;
  scope: string;
}

function todayIsoDate(): string {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function formatTime(value: string | null): string {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function formatEventLine(event: CalendarEventView): string {
  const start = event.start.dateTime ?? event.start.date ?? "";
  const end = event.end.dateTime ?? event.end.date ?? "";
  if (event.start.date && !event.start.dateTime) {
    return `${event.summary} — all day`;
  }
  return `${formatTime(start)} – ${formatTime(end)} · ${event.summary}${
    event.location ? ` · ${event.location}` : ""
  }`;
}

function CalendarPageContent() {
  const { configured, loading } = useAuth();
  const [status, setStatus] = useState<StatusResponse | null>(null);
  const [statusError, setStatusError] = useState("");
  const [events, setEvents] = useState<CalendarEventView[]>([]);
  const [eventsError, setEventsError] = useState("");
  const [eventsLoading, setEventsLoading] = useState(false);
  const [date, setDate] = useState(todayIsoDate());
  // Google redirect outcomes (?google_connected=1, ?google_error=...) are
  // read once, lazily, from the query string — not set inside an effect.
  // (window is absent during prerender, so the initializer guards it.)
  const [notice, setNotice] = useState(() => {
    if (typeof window === "undefined") return "";
    const params = new URLSearchParams(window.location.search);
    if (params.get("google_connected")) return "Google Calendar connected.";
    return params.get("google_error") ?? "";
  });
  const [askQuestion, setAskQuestion] = useState("");
  const [askAnswer, setAskAnswer] = useState("");
  const [askBusy, setAskBusy] = useState(false);
  const [title, setTitle] = useState("");
  const [startTime, setStartTime] = useState("10:00");
  const [endTime, setEndTime] = useState("11:00");
  const [addError, setAddError] = useState("");
  const [addBusy, setAddBusy] = useState(false);

  // Initial status load; when the callback redirected here with
  // ?google_setup=1, finish the connection first (the callback left a
  // signed setup cookie, and this call turns it into a stored
  // connection). Same shape as the profile load in Settings: an inline
  // async function with a cancelled guard.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      // Read the query string directly (instead of useSearchParams) so
      // the page does not need a Suspense boundary to prerender.
      if (
        new URLSearchParams(window.location.search).get("google_setup")
      ) {
        try {
          const headers = await getAuthHeaders();
          const response = await fetch("/api/integrations/google/complete", {
            method: "POST",
            headers,
          });
          const json = (await response.json()) as { error?: string };
          if (!cancelled) {
            setNotice(
              response.ok
                ? "Google Calendar connected."
                : (json.error ??
                  "Could not finish connecting Google Calendar.")
            );
          }
        } catch {
          if (!cancelled) {
            setNotice("Could not finish connecting Google Calendar.");
          }
        }
      }
      try {
        const headers = await getAuthHeaders();
        const response = await fetch("/api/integrations/google/status", {
          headers,
        });
        const json = (await response.json()) as StatusResponse;
        if (!cancelled) setStatus(json);
      } catch {
        if (!cancelled) {
          setStatusError("Could not check the Google Calendar connection.");
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const loadEvents = useCallback(async (day: string) => {
    // getAuthHeaders() awaits first: the setState calls below happen
    // after an await, not synchronously (keeps the set-state-in-effect
    // rule happy when this is called from an effect).
    let headers: Record<string, string>;
    try {
      headers = await getAuthHeaders();
    } catch {
      setEventsError("Could not load events. Check your connection.");
      return;
    }
    setEventsLoading(true);
    setEventsError("");
    try {
      const response = await fetch(
        `/api/calendar/events?date=${encodeURIComponent(day)}`,
        { headers }
      );
      const json = (await response.json()) as {
        events?: CalendarEventView[];
        error?: string;
      };
      if (!response.ok) {
        setEventsError(json.error ?? "Could not load events.");
        setEvents([]);
        return;
      }
      setEvents(json.events ?? []);
    } catch {
      setEventsError("Could not load events. Check your connection.");
      setEvents([]);
    } finally {
      setEventsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!status?.connected) return;
    // Inline async call (same shape as the status load above): the
    // setState calls inside loadEvents run after its awaits.
    void (async () => {
      await loadEvents(date);
    })();
  }, [status?.connected, date, loadEvents]);

  const handleDisconnect = async () => {
    try {
      const headers = await getAuthHeaders();
      const response = await fetch("/api/integrations/google/disconnect", {
        method: "POST",
        headers,
      });
      if (response.ok) {
        setStatus((prev) => (prev ? { ...prev, connected: false } : prev));
        setEvents([]);
        setNotice("Google Calendar disconnected.");
      } else {
        setNotice("Could not disconnect Google Calendar.");
      }
    } catch {
      setNotice("Could not disconnect Google Calendar.");
    }
  };

  const handleAsk = async () => {
    const question = askQuestion.trim();
    if (!question) return;
    setAskBusy(true);
    setAskAnswer("");
    try {
      const headers = await getAuthHeaders();
      const response = await fetch("/api/calendar/ask", {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({ question }),
      });
      const json = (await response.json()) as {
        answer?: string;
        error?: string;
      };
      setAskAnswer(
        response.ok
          ? (json.answer ?? "")
          : (json.error ?? "Could not answer that.")
      );
      if (response.ok) void loadEvents(date);
    } catch {
      setAskAnswer("Could not answer that. Check your connection.");
    } finally {
      setAskBusy(false);
    }
  };

  const handleAdd = async () => {
    if (!title.trim()) {
      setAddError("Give the event a title.");
      return;
    }
    setAddBusy(true);
    setAddError("");
    try {
      const headers = await getAuthHeaders();
      const response = await fetch("/api/calendar/events", {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({
          summary: title.trim(),
          startIso: `${date}T${startTime}:00+05:30`,
          endIso: `${date}T${endTime}:00+05:30`,
        }),
      });
      const json = (await response.json()) as { error?: string };
      if (!response.ok) {
        setAddError(json.error ?? "Could not add the event.");
        return;
      }
      setTitle("");
      setNotice("Event added.");
      void loadEvents(date);
    } catch {
      setAddError("Could not add the event. Check your connection.");
    } finally {
      setAddBusy(false);
    }
  };

  return (
    <AppShell
      title="Calendar"
      description="Your Google Calendar, inside ANVIX."
    >
      <div className="mx-auto w-full max-w-4xl space-y-6 pb-10">
        <section className="rounded-3xl border border-white/[0.08] bg-surface p-5 sm:p-8">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-gold/20 bg-gold/[0.07]">
              <CalendarIcon className="h-4 w-4 text-gold" />
            </div>
            <div>
              <h2 className="text-xl font-semibold tracking-tight text-white">
                Google Calendar
              </h2>
              <p className="mt-0.5 text-sm text-zinc-400">
                Ask what is on your day, or add events without leaving ANVIX.
              </p>
            </div>
          </div>

          {notice && (
            <p className="mt-4 rounded-lg border border-white/[0.08] bg-black/20 px-3 py-2 text-xs leading-5 text-zinc-300">
              {notice}
            </p>
          )}

          {loading ? (
            <p className="mt-4 text-sm text-zinc-400">
              Checking your account…
            </p>
          ) : !configured ? (
            <p className="mt-4 text-sm leading-6 text-zinc-400">
              Calendar isn&apos;t available yet. Nothing is wrong on your
              side — please check back later. Chat still works in the
              meantime.
            </p>
          ) : statusError ? (
            <p className="mt-4 text-sm text-zinc-400">{statusError}</p>
          ) : status && !status.configured ? (
            <div className="mt-4 space-y-2">
              <p className="text-sm font-medium text-zinc-200">
                Calendar isn&apos;t available yet.
              </p>
              <p className="text-sm leading-6 text-zinc-400">
                No Google account is connected, and nothing has been
                shared with Google. Nothing is wrong on your side — the
                option to connect will appear here once calendar is set
                up. Please check back later; chat still works in the
                meantime.
              </p>
            </div>
          ) : status && !status.connected ? (
            <div className="mt-4 space-y-3">
              <p className="text-sm leading-6 text-zinc-400">
                Connect your Google account to read and add events. ANVIX
                asks only for Calendar access — it never reads your Gmail.
              </p>
              <a
                href="/api/integrations/google/auth"
                className="inline-flex items-center gap-2 rounded-lg bg-gold px-4 py-2 text-xs font-semibold text-black transition hover:bg-gold-hover"
              >
                <Link2 className="h-3.5 w-3.5" />
                Connect Google Calendar
              </a>
              {/* Honest empty state (Q3 Pages): without a Google
                  connection there is no calendar grid, no events
                  list and no add-event form on this page — say so,
                  instead of leaving the card bare below the
                  connect button. Those sections appear here once
                  the connection is made. No full calendar is
                  built here; that is a separate feature decision. */}
              <p className="text-sm leading-6 text-zinc-400">
                Until a Google account is connected there is nothing
                else to show here — no events list, no day view and
                no way to add events. They appear on this page once
                the connection is made.
              </p>
            </div>
          ) : status?.connected ? (
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm text-zinc-400">
                Connected to Google Calendar.
              </p>
              <button
                type="button"
                onClick={() => void handleDisconnect()}
                className="inline-flex items-center gap-2 rounded-lg border border-white/[0.1] px-3 py-2 text-xs font-medium text-zinc-300 transition hover:border-white/[0.2] hover:text-white"
              >
                <LogOut className="h-3.5 w-3.5" />
                Disconnect
              </button>
            </div>
          ) : (
            // Status still loading (no error, no status yet): say so
            // instead of leaving the card bare below its header.
            <p className="mt-4 text-sm text-zinc-400">
              Checking your Google Calendar connection…
            </p>
          )}
        </section>

        {status?.connected && (
          <>
            {/* ASK */}
            <section className="rounded-2xl border border-white/[0.07] bg-surface p-5">
              <div className="flex items-center gap-3">
                <MessageSquareText className="h-4 w-4 text-gold" />
                <h3 className="text-sm font-semibold text-white">
                  Ask your calendar
                </h3>
              </div>
              <div className="mt-3 flex flex-wrap gap-3">
                <label htmlFor="calendar-ask-input" className="sr-only">
                  Ask your calendar
                </label>
                <input
                  id="calendar-ask-input"
                  value={askQuestion}
                  onChange={(event) => setAskQuestion(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") void handleAsk();
                  }}
                  placeholder="What is on my calendar today?"
                  className="h-10 min-w-56 flex-1 rounded-lg border border-white/[0.08] bg-chat-canvas px-3 text-sm text-zinc-100 outline-none transition placeholder:text-zinc-400 focus:border-gold/40"
                />
                <button
                  type="button"
                  onClick={() => void handleAsk()}
                  disabled={askBusy || !askQuestion.trim()}
                  className="inline-flex h-10 items-center rounded-lg bg-gold px-4 text-xs font-semibold text-black transition hover:bg-gold-hover disabled:opacity-50"
                >
                  {askBusy ? "Asking…" : "Ask"}
                </button>
              </div>
              {askAnswer && (
                <p className="mt-3 text-sm leading-6 text-zinc-300">
                  {askAnswer}
                </p>
              )}
            </section>

            {/* DAY VIEW */}
            <section className="rounded-2xl border border-white/[0.07] bg-surface p-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h3 className="text-sm font-semibold text-white">
                  Events
                </h3>
                <div className="flex items-center gap-2">
                  <label
                    htmlFor="calendar-date-input"
                    className="text-xs text-zinc-400"
                  >
                    Date
                  </label>
                  <input
                    id="calendar-date-input"
                    type="date"
                    value={date}
                    onChange={(event) => setDate(event.target.value)}
                    className="h-9 rounded-lg border border-white/[0.08] bg-chat-canvas px-3 text-sm text-zinc-100 outline-none focus:border-gold/40"
                  />
                  <button
                    type="button"
                    onClick={() => void loadEvents(date)}
                    disabled={eventsLoading}
                    aria-label="Reload events"
                    className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-white/[0.1] text-zinc-300 transition hover:border-white/[0.2] hover:text-white disabled:opacity-50"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              {eventsLoading ? (
                <p className="mt-3 text-sm text-zinc-400">Loading events…</p>
              ) : eventsError ? (
                <p className="mt-3 text-sm text-zinc-400">{eventsError}</p>
              ) : events.length === 0 ? (
                <p className="mt-3 text-sm text-zinc-400">
                  Nothing on your calendar for this day.
                </p>
              ) : (
                <ul className="mt-3 space-y-2">
                  {events.map((event) => (
                    <li
                      key={event.id}
                      className="rounded-lg border border-white/[0.06] bg-black/20 px-3 py-2 text-sm text-zinc-200"
                    >
                      {event.htmlLink ? (
                        <a
                          href={event.htmlLink}
                          target="_blank"
                          rel="noreferrer"
                          className="hover:text-white hover:underline"
                        >
                          {formatEventLine(event)}
                        </a>
                      ) : (
                        formatEventLine(event)
                      )}
                      {event.description && (
                        <span className="block text-xs text-zinc-400">
                          {event.description}
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </section>

            {/* ADD EVENT */}
            <section className="rounded-2xl border border-white/[0.07] bg-surface p-5">
              <div className="flex items-center gap-3">
                <CalendarPlus className="h-4 w-4 text-gold" />
                <h3 className="text-sm font-semibold text-white">
                  Add an event
                </h3>
              </div>
              <div className="mt-3 flex flex-wrap gap-3">
                <label htmlFor="calendar-event-title" className="sr-only">
                  Event title
                </label>
                <input
                  id="calendar-event-title"
                  value={title}
                  onChange={(event) => setTitle(event.target.value)}
                  placeholder="Event title"
                  className="h-10 min-w-56 flex-1 rounded-lg border border-white/[0.08] bg-chat-canvas px-3 text-sm text-zinc-100 outline-none transition placeholder:text-zinc-400 focus:border-gold/40"
                />
                <input
                  type="time"
                  value={startTime}
                  onChange={(event) => setStartTime(event.target.value)}
                  aria-label="Start time"
                  className="h-10 rounded-lg border border-white/[0.08] bg-chat-canvas px-3 text-sm text-zinc-100 outline-none focus:border-gold/40"
                />
                <input
                  type="time"
                  value={endTime}
                  onChange={(event) => setEndTime(event.target.value)}
                  aria-label="End time"
                  className="h-10 rounded-lg border border-white/[0.08] bg-chat-canvas px-3 text-sm text-zinc-100 outline-none focus:border-gold/40"
                />
                <button
                  type="button"
                  onClick={() => void handleAdd()}
                  disabled={addBusy}
                  className="inline-flex h-10 items-center rounded-lg bg-gold px-4 text-xs font-semibold text-black transition hover:bg-gold-hover disabled:opacity-50"
                >
                  {addBusy ? "Adding…" : "Add event"}
                </button>
              </div>
              {addError && (
                <p className="mt-2 text-xs text-zinc-400">{addError}</p>
              )}
              <p className="mt-2 text-xs text-zinc-400">
                Times are Asia/Kolkata, on the day picked above.
              </p>
            </section>
          </>
        )}
      </div>
    </AppShell>
  );
}

export default function CalendarPage() {
  return (
    <AuthGate>
      <CalendarPageContent />
    </AuthGate>
  );
}
