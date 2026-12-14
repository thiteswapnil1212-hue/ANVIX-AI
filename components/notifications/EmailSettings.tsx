"use client";

import { useEffect, useState } from "react";
import { Mail } from "lucide-react";
import { useAuth } from "@/components/auth/AuthProvider";
import { getAuthHeaders } from "@/lib/api/auth-headers";
import { Button } from "@/components/ui/button";

/**
 * Email notification settings card.
 *
 * Shows the Resend status honestly: unconfigured without RESEND_API_KEY,
 * and — once configured — the sender address and how much of today's
 * free-tier allowance (100/day hard cap) this instance has used. The
 * test buttons send a welcome / digest sample to the user's own address.
 */
export default function EmailSettings() {
  const { user, loading: authLoading } = useAuth();
  const [loading, setLoading] = useState(true);
  const [configured, setConfigured] = useState(false);
  const [from, setFrom] = useState<string | null>(null);
  const [dailyUsed, setDailyUsed] = useState<number | null>(null);
  const [dailyLimit, setDailyLimit] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");

  // Signed-in only: the status route 401s without a session, so a
  // guest visit used to fire a doomed request (and a console 401)
  // on every settings load. Same shape as ApiKeysPanel /
  // PastResearchRuns — the effect no-ops while signed out, and the
  // render below shows the sign-in state instead.
  useEffect(() => {
    if (!user) return;
    let cancelled = false;

    void (async () => {
      try {
        const headers = await getAuthHeaders();
        const response = await fetch("/api/notifications/email/status", {
          headers,
        });
        const data = (await response.json()) as {
          configured?: boolean;
          from?: string;
          dailyUsed?: number;
          dailyLimit?: number;
        };
        if (cancelled) return;
        setConfigured(data.configured === true);
        setFrom(data.from ?? null);
        setDailyUsed(data.dailyUsed ?? null);
        setDailyLimit(data.dailyLimit ?? null);
      } catch {
        if (!cancelled) setStatus("Could not check email status.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [user]);

  const sendSample = async (kind: "welcome" | "digest") => {
    setBusy(true);
    setStatus(`Sending ${kind} sample…`);
    try {
      const headers = await getAuthHeaders();
      const response = await fetch("/api/notifications/email/send", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify({ kind }),
      });
      const data = (await response.json()) as { error?: string };
      if (!response.ok) {
        setStatus(data.error ?? "Could not send the sample email.");
      } else {
        setStatus(
          `Sample ${kind} email sent — check your inbox (and spam folder).`
        );
      }
    } catch {
      setStatus("Could not send the sample email.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rounded-card border border-line bg-surface p-5 sm:p-6">
      <div className="flex items-start gap-3">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-line bg-black/20">
          <Mail className="h-4 w-4 text-gold" />
        </div>
        <div>
          <h3 className="text-sm font-semibold text-white">
            Email notifications
          </h3>
          <p className="mt-1 text-xs leading-5 text-zinc-400">
            Welcome, password-reset, and digest mail via Resend (free tier:
            3,000/month, hard-capped at 100/day). This fills the gap left
            by Supabase auth email, which is capped at 2/hour by default.
          </p>
        </div>
      </div>

      <div className="mt-4">
        {authLoading ? (
          <p className="text-xs text-zinc-400">Checking your account…</p>
        ) : !user ? (
          <p className="text-xs leading-5 text-zinc-400">
            Sign in to manage email notifications.
          </p>
        ) : loading ? (
          <p className="text-xs text-zinc-400">Checking email status…</p>
        ) : !configured ? (
          <div>
            <span className="eyebrow text-gold">Coming soon</span>
            <p className="mt-1.5 text-small text-zinc-400">
              Email notifications aren&rsquo;t available yet. When they
              launch, you&rsquo;ll be able to turn them on here — nothing
              for you to set up.
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            <p className="text-xs leading-5 text-zinc-400">
              Sending from <span className="font-mono">{from}</span>
              {dailyUsed !== null && dailyLimit !== null && (
                <> — {dailyUsed} of {dailyLimit} emails used today.</>
              )}
            </p>
            <div className="flex flex-wrap items-center gap-3">
              <Button
                type="button"
                onClick={() => void sendSample("welcome")}
                disabled={busy}
               
              >
                Send welcome sample
              </Button>
              <Button variant="outline"
                type="button"
                onClick={() => void sendSample("digest")}
                disabled={busy}
               
              >
                Send digest sample
              </Button>
            </div>
          </div>
        )}

        {status && <p className="mt-3 text-xs text-zinc-400">{status}</p>}
      </div>
    </div>
  );
}
