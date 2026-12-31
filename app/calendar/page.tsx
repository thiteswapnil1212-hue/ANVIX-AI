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
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { TextInput } from "@/components/ui/text-input";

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
      description="Your Google Calendar, inside ANVIX."
    >
      <div className="mx-auto w-full max-w-4xl space-y-6 px-4 pb-10 sm:px-6">
        <section className="rounded-card border border-line bg-surface p-5 sm:p-8">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-gold/20 bg-gold/10">
              <CalendarIcon className="h-4 w-4 text-gold" />
            </div>
            <div>
              <h1 className="text-h1 text-white">
                Google Calendar
              </h1>
              <p className="mt-0.5 text-body text-zinc-400">
                Ask what is on your day, or add events without leaving ANVIX.
              </p>
            </div>
          </div>

          {notice && (
            <p className="mt-4 rounded-lg border border-line-soft bg-black/20 px-3 py-2 text-small text-zinc-300">
              {notice}
            </p>
          )}

          {loading ? (
            <p role="status" className="mt-4 text-sm text-zinc-400">
              Checking your account…
            </p>
          ) : !configured ? (
            <div className="mt-4 space-y-2">
              <span className="inline-flex rounded-full border border-gold/20 bg-gold/10 px-2.5 py-1 eyebrow text-gold">
                Coming soon
              </span>
              <p className="text-body text-zinc-400">
                Calendar isn&apos;t available yet. When it arrives, you
                will be able to see your schedule here, ask what is on
                your day, and add events without leaving ANVIX. Nothing
                is wrong on your side — please check back later. Chat
                still works in the meantime.
              </p>
              <Link href="/chat" className="mt-3 inline-flex min-h-11 items-center rounded-lg bg-gold px-4 text-sm font-semibold text-black transition hover:bg-gold-hover">
                Open chat
              </Link>
            </div>
          ) : statusError ? (
            <div className="mt-4">
              <p role="alert" className="text-sm text-zinc-400">{statusError}</p>
              <Button type="button" variant="outline" size="sm" className="mt-3" onClick={() => window.location.reload()}>
                Try again
              </Button>
            </div>
          ) : status && !status.configured ? (
            <div className="mt-4 space-y-2">
              <span className="inline-flex rounded-full border border-gold/20 bg-gold/10 px-2.5 py-1 eyebrow text-gold">
                Coming soon
              </span>
              <p className="text-small font-medium text-zinc-200">
                Calendar isn&apos;t available yet.
              </p>
              <p className="text-body text-zinc-400">
                When it arrives, connecting your Google Calendar will
                let you see your schedule here, ask what is on your
                day, and add events without leaving ANVIX. No Google
                account is connected, and nothing has been shared with
                Google. Nothing is wrong on your side — the
                option to connect will appear here once calendar is set
                up. Please check back later; chat still works in the
                meantime.
              </p>
              <Link href="/chat" className="mt-3 inline-flex min-h-11 items-center rounded-lg bg-gold px-4 text-sm font-semibold text-black transition hover:bg-gold-hover">
                Open chat
              </Link>
            </div>
          ) : status && !status.connected ? (
            <div className="mt-4 space-y-3">
              <p className="text-body text-zinc-400">
                Connect your Google account to read and add events. ANVIX
                asks only for Calendar access — it never reads your Gmail.
              </p>
              <a
                href="/api/integrations/google/auth"
                className="inline-flex items-center gap-2 rounded-lg bg-gold px-4 py-2 text-micro font-semibold text-black transition hover:bg-gold-hover"
              >
                <Link2 className="h-4 w-4" />
                Connect Google Calendar
              </a>
              {/* Honest empty state (Q3 Pages): without a Google
                  connection there is no calendar grid, no events
                  list and no add-event form on this page — say so,
                  instead of leaving the card bare below the
                  connect button. Those sections appear here once
                  the connection is made. No full calendar is
                  built here; that is a separate feature decision. */}
              <p className="text-body text-zinc-400">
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
              <Button variant="outline" size="sm"
                type="button"
                onClick={() => void handleDisconnect()}
               
              >
                <LogOut className="h-4 w-4" />
                Disconnect
              </Button>
            </div>
          ) : (
            // Status still loading (no error, no status yet): say so
            // instead of leaving the card bare below its header.
            <p role="status" className="mt-4 text-sm text-zinc-400">
              Checking your Google Calendar connection…
            </p>
          )}
        </section>

        {status?.connected && (
          <>
            {/* ASK */}
            <section className="rounded-card border border-line bg-surface p-5">
              <div className="flex items-center gap-3">
                <MessageSquareText className="h-4 w-4 text-gold" />
                <h3 className="text-h3 text-white">
                  Ask your calendar
                </h3>
              </div>
              <div className="mt-3 flex flex-wrap gap-3">
                <label htmlFor="calendar-ask-input" className="sr-only">
                  Ask your calendar
                </label>
                <TextInput
                  id="calendar-ask-input"
                  value={askQuestion}
                  onChange={(event) => setAskQuestion(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") void handleAsk();
                  }}
                  placeholder="What is on my calendar today?"
                  className="min-w-0 flex-1"
                />
                <Button
                  type="button"
                  onClick={() => void handleAsk()}
                  disabled={askBusy || !askQuestion.trim()}
                 
                >
                  {askBusy ? "Asking…" : "Ask"}
                </Button>
              </div>
              {askAnswer && (
                <p className="mt-3 text-body text-zinc-300">
                  {askAnswer}
                </p>
              )}
            </section>

            {/* DAY VIEW */}
            <section className="rounded-card border border-line bg-surface p-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h3 className="text-h3 text-white">
                  Events
                </h3>
                <div className="flex items-center gap-2">
                  <label
                    htmlFor="calendar-date-input"
                    className="text-micro text-zinc-400"
                  >
                    Date
                  </label>
                  <TextInput
                    id="calendar-date-input"
                    type="date"
                    value={date}
                    onChange={(event) => setDate(event.target.value)}
                    className="h-9 w-auto"
                  />
                  <Button variant="outline" size="icon"
                    type="button"
                    onClick={() => void loadEvents(date)}
                    disabled={eventsLoading}
                    aria-label="Reload events"
                   
                  >
                    <RefreshCw className="h-4 w-4" />
                  </Button>
                </div>
              </div>

              {eventsLoading ? (
                <p role="status" className="mt-3 text-sm text-zinc-400">Loading events…</p>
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
                      className="rounded-lg border border-line-soft bg-black/20 px-3 py-2 text-sm text-zinc-200"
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
                        <span className="block text-micro text-zinc-400">
                          {event.description}
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </section>

            {/* ADD EVENT */}
            <section className="rounded-card border border-line bg-surface p-5">
              <div className="flex items-center gap-3">
                <CalendarPlus className="h-4 w-4 text-gold" />
                <h3 className="text-h3 text-white">
                  Add an event
                </h3>
              </div>
              <div className="mt-3 flex flex-wrap gap-3">
                <label htmlFor="calendar-event-title" className="sr-only">
                  Event title
                </label>
                <TextInput
                  id="calendar-event-title"
                  value={title}
                  onChange={(event) => setTitle(event.target.value)}
                  placeholder="Event title"
                  className="min-w-0 flex-1"
                />
                <TextInput
                  type="time"
                  value={startTime}
                  onChange={(event) => setStartTime(event.target.value)}
                  aria-label="Start time"
                  className="w-auto"
                />
                <TextInput
                  type="time"
                  value={endTime}
                  onChange={(event) => setEndTime(event.target.value)}
                  aria-label="End time"
                  className="w-auto"
                />
                <Button
                  type="button"
                  onClick={() => void handleAdd()}
                  disabled={addBusy}
                 
                >
                  {addBusy ? "Adding…" : "Add event"}
                </Button>
              </div>
              {addError && (
                <p className="mt-2 text-micro text-zinc-400">{addError}</p>
              )}
              <p className="mt-2 text-micro text-zinc-400">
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
