"use client";

import { useEffect, type ReactNode } from "react";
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
      <main className="flex min-h-screen flex-col items-center justify-center bg-[#09090B] px-4 text-center">
        <p className="text-sm font-semibold uppercase tracking-[0.4em] text-[#D4AF37]">
          ANVIX AI
        </p>
        <p className="mt-4 text-sm leading-6 text-zinc-400">
          Checking your session…
        </p>
      </main>
    );
  }

  return <>{children}</>;
}
