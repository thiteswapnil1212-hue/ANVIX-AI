"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import type { Session, User } from "@supabase/supabase-js";
import { isSupabaseConfigured, supabase } from "@/lib/supabase/client";
import { getAuthHeaders } from "@/lib/api/auth-headers";
import { USE_OWN_KEY_STORAGE_KEY } from "@/lib/byok/client";
import {
  clearStoredOpenRouterKey,
  setCompareKeyUserId,
} from "@/lib/compare-client";
import {
  clearStoredAssistantSelection,
  setAssistantSelectionUserId,
} from "@/lib/assistants";
import {
  clearCachedInferredLabels,
  resetPersonalisationProfileSession,
} from "@/lib/personalisation-profile";
import {
  clearSignalStore,
  setSignalStoreUserId,
} from "@/lib/personalisation-signals";
import { withTimeout } from "@/lib/live/voice-timeout";

/**
 * Bound for the initial session check (P2-19, P6's stated follow-up):
 * getSession() has no timeout of its own, so a hung auth request
 * left the gate on "Checking your session…" until the gate's own 5 s
 * fallback link appeared. 10 s, then the gate resolves and
 * onAuthStateChange still delivers the real session if it ever lands.
 *
 * F-P2-1: the same 10 s bounds the hang fallback below (one null
 * vote alone never resolves loading, so a hung INITIAL_SESSION
 * needs its own bound).
 */
const GET_SESSION_TIMEOUT_MS = 10_000;

/**
 * Bound for the best-effort GitHub disconnect during sign-out
 * (A6 item 34): the disconnect fetch had no timeout, so a cold or
 * stalled /api/github/disconnect round-trip held the UI on
 * "Signing out…" for ~10 s before the real sign-out even started.
 * The route's own token verify is capped at 2 s server-side, so a
 * healthy disconnect finishes well inside this bound; a timed-out
 * disconnect is ignored like any other disconnect failure and
 * sign-out proceeds.
 */
const GITHUB_DISCONNECT_TIMEOUT_MS = 2_000;

interface AuthContextValue {
  /** True when this deployment has Supabase env vars set. */
  configured: boolean;
  user: User | null;
  session: Session | null;
  /** True until the initial session check resolves. */
  loading: boolean;
  /**
   * True when the current session came from a password-recovery link.
   * The auth page uses this to show the set-a-new-password form instead
   * of bouncing the user to chat. Cleared once the password is updated
   * (USER_UPDATED), on any other sign-in, and on sign-out.
   */
  isPasswordRecovery: boolean;
  /**
   * Signs out. Returns true only when Supabase confirmed the sign-out —
   * on failure (e.g. network) it returns false and the session state
   * is left untouched, so the UI never claims signed-out while the
   * server session is still valid. The LOCAL per-account data is
   * still cleared on failure (A1 item 43) — it must not survive a
   * failed sign-out and leak to the next user of a shared browser.
   */
  signOut: () => Promise<boolean>;
}

const AuthContext = createContext<AuthContextValue>({
  configured: false,
  user: null,
  session: null,
  loading: true,
  isPasswordRecovery: false,
  signOut: async () => false,
});

export function useAuth(): AuthContextValue {
  return useContext(AuthContext);
}

export default function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const [isPasswordRecovery, setIsPasswordRecovery] = useState(false);

  useEffect(() => {
    if (!supabase) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- no auth client on this deployment; resolve loading immediately
      setLoading(false);
      return;
    }

    let cancelled = false;

    // F-P2-1 (session-hydration race): the initial session check
    // used to have TWO owners of the first paint — getSession() and
    // the onAuthStateChange subscription — and either one could
    // resolve `loading` with `user: null` while the other still had
    // a session to deliver, so the landing first painted the
    // logged-out variant ("Sign In") and then flipped to the
    // signed-in Account menu. Now a session always wins and
    // signed-out is only resolved when BOTH paths agree there is no
    // session: a non-null session from either path sets it and
    // resolves loading at once; a null only counts as a vote, and
    // loading resolves as signed-out only on the second null vote.
    // Later events (SIGNED_IN, SIGNED_OUT, TOKEN_REFRESHED) stay
    // authoritative on their own — they are post-initial, not
    // first-paint guesses.
    let initialResolved = false;
    let sawSession = false;
    let nullVotes = 0;
    const applyInitialSession = (session: Session | null) => {
      if (session) {
        sawSession = true;
        if (cancelled) return;
        setSession(session);
        if (!initialResolved) {
          initialResolved = true;
          setLoading(false);
        }
        return;
      }
      if (sawSession || initialResolved) return;
      nullVotes += 1;
      if (nullVotes >= 2 && !cancelled) {
        initialResolved = true;
        setSession(null);
        setLoading(false);
      }
    };

    withTimeout(
      supabase.auth.getSession(),
      GET_SESSION_TIMEOUT_MS,
      "Session check timed out."
    )
      .then(({ data }) => {
        if (cancelled) return;
        applyInitialSession(data.session);
      })
      .catch(() => {
        // The 10 s bound (P2-19): a hung getSession must not hold
        // the gate on "Checking your session…" forever. This resolves
        // loading, never the session — if INITIAL_SESSION still
        // delivers one afterwards, applyInitialSession sets it.
        if (cancelled || initialResolved) return;
        initialResolved = true;
        setLoading(false);
      });

    // Hang fallback for the other half of the pair: getSession()
    // can resolve null while INITIAL_SESSION never arrives — one
    // null vote alone never resolves loading, so without this the
    // gate could sit on "Checking your session…" past the bound.
    // Same 10 s as the getSession race above.
    const hangFallback = setTimeout(() => {
      if (cancelled || initialResolved) return;
      initialResolved = true;
      setLoading(false);
    }, GET_SESSION_TIMEOUT_MS);

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, nextSession) => {
      if (cancelled) return;
      if (event === "INITIAL_SESSION") {
        applyInitialSession(nextSession);
        return;
      }
      if (nextSession) sawSession = true;
      setSession(nextSession);
      setLoading(false);
      if (event === "PASSWORD_RECOVERY") {
        setIsPasswordRecovery(true);
      } else if (
        event === "USER_UPDATED" ||
        event === "SIGNED_IN" ||
        event === "SIGNED_OUT" ||
        event === "TOKEN_REFRESHED"
      ) {
        // INITIAL_SESSION returns early above, so it never reaches
        // this branch.
        setIsPasswordRecovery(false);
      }
    });

    return () => {
      cancelled = true;
      clearTimeout(hangFallback);
      subscription.unsubscribe();
    };
  }, []);

  // Per-user local stores (audit C3): the assistant selection and
  // the OpenRouter compare key are scoped to the signed-in user.
  // Bind on EVERY render, before children render (the ChatLayout
  // personalisation pattern) — ChatInput reads the selection in a
  // render-time initializer, so an effect bind would land after
  // that first read and the selection would never restore. The
  // setters are idempotent for the same user; null (signed out)
  // unbinds and both stores fail closed. ChatInput/ComparePanel
  // additionally re-read on user change for SPA account switches.
  setAssistantSelectionUserId(session?.user?.id ?? null);
  setCompareKeyUserId(session?.user?.id ?? null);

  const signOut = useCallback(async () => {
    if (!supabase) return false;
    // Clear the GitHub token cookie first, while the session is
    // still valid (the disconnect route requires ANVIX auth).
    // Best-effort, but not silent (A-P2-1): a failed first attempt
    // (offline, flaky network, or a non-2xx) is retried once before
    // sign-out completes, so a transient failure does not leave the
    // `repo`-scope token for the next user of a shared browser.
    // Sign-out itself must never fail because of this — after the
    // retry, a still-failing disconnect proceeds, and a failed
    // Supabase sign-out below keeps the session — and the token —
    // untouched. Without this, the `repo`-scope GitHub token
    // survived sign-out and the next user of a shared browser
    // inherited the previous user's GitHub identity.
    // A6 item 34: bounded — the disconnect is best-effort and must
    // never gate sign-out. withTimeout races the whole step
    // (header retrieval + fetch) against the bound; on timeout the
    // rejection is ignored below and sign-out proceeds. The
    // in-flight fetch may still complete in the background and
    // clear the cookie.
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const response = await withTimeout(
          (async () =>
            fetch("/api/github/disconnect", {
              method: "POST",
              headers: await getAuthHeaders(),
            }))(),
          GITHUB_DISCONNECT_TIMEOUT_MS,
          "GitHub disconnect timed out."
        );
        if (response.ok) break;
      } catch {
        // Ignore: the cookie clear is best-effort.
        // The loop retries once; a second failure falls through
        // and sign-out proceeds — see the comment above.
      }
    }
    // A1 item 43: the local clear ALWAYS runs, even when the server
    // sign-out below fails — local per-account data must not
    // survive a failed sign-out and leak to the next user of a
    // shared browser. Only the session state (setSession(null))
    // and the true return stay gated on success, so the UI never
    // claims signed-out while the server session is still valid.
    let signOutFailed = false;
    try {
      const { error } = await supabase.auth.signOut();
      if (error) signOutFailed = true;
    } catch {
      signOutFailed = true;
    }
    // Clear the per-account local flags (P2-18): the BYOK "use own
    // key" toggle and the compare key live in this browser, not in
    // the account — without this the next user of a shared browser
    // inherits the previous user's key choices. DeleteAccountSection
    // clears the same two on deletion; sign-out must do the same.
    //
    // Per-user personalisation (leak fix): the inferred-labels
    // cache and the signal store are the same class of bug — the
    // next user of a shared browser would inherit the previous
    // user's suggestions and assistant ranking. Clear both, then
    // unbind (clear FIRST: the clears write to the bound user's
    // key, and unbinding first would leave that key untouched).
    // A1 item 6: resetPersonalisationProfileSession re-arms the
    // once-per-session inference trigger for the next user (and
    // unbinds the cache) — it runs AFTER the clears, because it
    // unbinds and an unbound clear would only sweep.
    // This is the shared path — SidebarFooter, Navbar, and
    // DeleteAccountSection all sign out through here.
    try {
      window.localStorage.removeItem(USE_OWN_KEY_STORAGE_KEY);
      // Clear BEFORE unbinding: the clears write to the bound
      // user's scoped key; unbinding first would leave it behind.
      clearStoredOpenRouterKey();
      clearStoredAssistantSelection();
      setCompareKeyUserId(null);
      setAssistantSelectionUserId(null);
      // Audit C3: generated project must not leak to the next
      // account on this browser.
      window.localStorage.removeItem("anvix.generatedProject");
      window.localStorage.removeItem("anvix.agentPrompt");
      window.localStorage.removeItem("anvix.landingPrompt");
      window.sessionStorage.removeItem("anvix.generatedProject");
      window.sessionStorage.removeItem("anvix.generatePrefill");
      clearCachedInferredLabels();
      clearSignalStore();
      resetPersonalisationProfileSession();
      setSignalStoreUserId(null);
    } catch {
      // Non-fatal: the flags are inert without the session.
    }
    if (signOutFailed) return false;
    setSession(null);
    return true;
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      configured: isSupabaseConfigured,
      user: session?.user ?? null,
      session,
      loading,
      isPasswordRecovery,
      signOut,
    }),
    [session, loading, isPasswordRecovery, signOut]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
