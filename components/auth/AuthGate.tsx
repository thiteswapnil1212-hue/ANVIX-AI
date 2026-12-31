"use client";

import { useEffect, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";

import { useAuth } from "@/components/auth/AuthProvider";

/**
 * ChatGPT-style auth wall (client gate).
 *
 * Wrap a protected page: while the session is loading, render a
 * skeleton — never a flash of the product. Once resolved, a
 * signed-out visitor is sent to `/auth?next=<current path>`; a
 * signed-in user sees the page. The gate is the client half of the
 * wall — the server half is the fail-closed 401 on every first-party
 * API route, so even if the bundle loads, no data flows without a
 * session.
 *
 * The redirect target is read from `window.location` (not
 * `useSearchParams`) so pages wrapped in this gate need no Suspense
 * boundary to prerender — the same pattern the calendar page uses
 * for its query-string reads.
 */
export default function AuthGate({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth();
  const router = useRouter();
  // P6: the session check has no timeout anywhere — AuthProvider's
  // getSession() can hang and this gate would show "Checking your
  // session…" forever. After 5 s of loading, offer the way out
  // instead of a dead spinner. UI fallback only: the provider hang
  // itself is a follow-up (race getSession against a timeout there).
  const [timedOut, setTimedOut] = useState(false);

  useEffect(() => {
    if (!loading) return;
    const timer = setTimeout(() => setTimedOut(true), 5_000);
    return () => clearTimeout(timer);
  }, [loading]);

  useEffect(() => {
    if (loading || user) return;
    const next =
      window.location.pathname + window.location.search;
    router.replace(
      `/auth?next=${encodeURIComponent(next)}`
    );
  }, [loading, user, router]);

  if (loading || !user) {
    return (
      <main id="main-content" className="flex min-h-screen flex-col items-center justify-center bg-background px-4 text-center">
        <p className="text-sm font-semibold uppercase tracking-[0.4em] text-gold">
          ANVIX AI
        </p>
        <p role="status" className="mt-4 text-sm leading-6 text-zinc-400">
          Checking your session…
        </p>
        {loading && timedOut && (
          <p className="mt-6 text-sm leading-6 text-zinc-400">
            Having trouble?{" "}
            <a href="/auth" className="text-gold underline">
              Go to sign-in
            </a>
          </p>
        )}
      </main>
    );
  }

  return <>{children}</>;
}
