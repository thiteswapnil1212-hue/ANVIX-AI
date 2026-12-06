
"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Image from "next/image";
// Logo via public URL, not a static import: /logo.png is served from
// public/logo.png.
import Link from "next/link";
import {
  ArrowLeft,
  ArrowRight,
  Eye,
  EyeOff,
  LockKeyhole,
  Mail,
  Sparkles,
  UserRound,
  CheckCircle2,
  Zap,
  BrainCircuit,
} from "lucide-react";

import { supabase } from "@/lib/supabase/client";
import { resolveAuthNext } from "@/lib/auth/next-target";
import { friendlyAuthError, GENERIC_SIGNUP_MESSAGE, isAlreadyRegisteredError } from "@/lib/supabase/auth-errors";
import {
  updatePassword,
  validateNewPassword,
} from "@/lib/supabase/password-reset";
import { useAuth } from "@/components/auth/AuthProvider";

type AuthMode = "signin" | "signup";

const NOT_CONFIGURED_MESSAGE =
  "Authentication is not connected on this deployment yet — the Supabase environment variables are missing, so accounts are unavailable and ANVIX cannot be used here.";

export default function AuthPage() {
  const router = useRouter();
  const { user, loading: authLoading, isPasswordRecovery } = useAuth();
  const [mode, setMode] = useState<AuthMode>("signin");
  const [submitting, setSubmitting] = useState(false);
  const [resetBusy, setResetBusy] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [message, setMessage] = useState("");
  // Password-reset completion state (F1).
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [recoverySubmitting, setRecoverySubmitting] = useState(false);
  const [recoveryMessage, setRecoveryMessage] = useState("");

  const isSignup = mode === "signup";
  // Where to return after sign-in: AuthGate sends signed-out
  // visitors here as /auth?next=<path>. Read the query string
  // directly (instead of useSearchParams) so this page needs no
  // Suspense boundary to prerender — the calendar page does the
  // same for its query-string reads. resolveAuthNext only ever
  // honours a same-origin path; anything else falls back to /chat.
  const [nextTarget] = useState(() => {
    if (typeof window === "undefined") return "/chat";
    return resolveAuthNext(
      new URLSearchParams(window.location.search).get("next")
    );
  });
  // True when the user just deleted their account: DeleteAccountSection
  // lands here as /auth?deleted=1 (P2-14). A plain neutral note, nothing
  // more — no redirect, no countdown.
  const [accountDeleted] = useState(() => {
    if (typeof window === "undefined") return false;
    return new URLSearchParams(window.location.search).get("deleted") === "1";
  });
  // True when this session came from a password-reset link: show the
  // set-a-new-password form instead of the sign-in form.
  const isRecovery = isPasswordRecovery && !!user;

  // Social sign-in buttons (Google, guest) are deliberately absent:
  // the Google provider is OFF in Supabase and guest mode was
  // removed by the auth wall — do NOT re-add either button here.
  // The "OR" divider below renders only when a social button
  // follows it, so with none present today it renders nothing
  // instead of dangling over the sign-in / sign-up switch. Flip
  // this to true only when a social button is actually rendered
  // below the divider.
  const hasSocialSignIn = false;

  useEffect(() => {
    // A recovery session must stay on this page until the new password
    // is set — otherwise the reset link silently bounces to chat.
    if (!authLoading && user && !isPasswordRecovery) {
      router.replace(nextTarget);
    }
  }, [authLoading, user, isPasswordRecovery, nextTarget, router]);

  function switchMode(nextMode: AuthMode) {
    setMode(nextMode);
    setMessage("");
    setShowPassword(false);
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setMessage("");

    if (isSignup && name.trim().length < 2) {
      setMessage("Please enter your full name.");
      return;
    }

    if (password.length < 8) {
      setMessage("Password must be at least 8 characters.");
      return;
    }

    if (isSignup && !acceptedTerms) {
      setMessage("Please accept the terms to continue.");
      return;
    }

    if (!supabase) {
      setMessage(NOT_CONFIGURED_MESSAGE);
      return;
    }

    setSubmitting(true);

    try {
      if (isSignup) {
        const { data, error } = await supabase.auth.signUp({
          email: email.trim(),
          password,
          options: {
            data: { display_name: name.trim() },
            // Explicit confirm/reset landing page — do not rely on
            // the Supabase Site URL alone. The allowlist must include
            // this origin's /auth (dashboard → URL Configuration).
            emailRedirectTo: `${window.location.origin}/auth`,
          },
        });

        if (error) {
          // Already-registered must be indistinguishable from a fresh
          // sign-up (P2-16): same message, same switch to sign-in —
          // the form must not confirm whether an email has an account.
          if (isAlreadyRegisteredError(error)) {
            setMessage(GENERIC_SIGNUP_MESSAGE);
            setPassword("");
            setMode("signin");
            return;
          }
          setMessage(friendlyAuthError(error));
          return;
        }

        if (!data.session) {
          setMessage(GENERIC_SIGNUP_MESSAGE);
          setPassword("");
          setMode("signin");
          return;
        }

        router.push(nextTarget);
        return;
      }

      const { error } = await supabase.auth.signInWithPassword({
        email: email.trim(),
        password,
      });

      if (error) {
        setMessage(friendlyAuthError(error));
        return;
      }

      router.push(nextTarget);
    } catch {
      setMessage("Something went wrong while contacting the auth service. Please try again.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleRecoverySubmit(
    event: React.FormEvent<HTMLFormElement>
  ) {
    event.preventDefault();
    setRecoveryMessage("");

    const validationError = validateNewPassword(newPassword, confirmPassword);
    if (validationError) {
      setRecoveryMessage(validationError);
      return;
    }

    if (!supabase) {
      setRecoveryMessage(NOT_CONFIGURED_MESSAGE);
      return;
    }

    setRecoverySubmitting(true);

    const errorMessage = await updatePassword(supabase, newPassword);

    setRecoverySubmitting(false);

    if (errorMessage) {
      setRecoveryMessage(errorMessage);
      return;
    }

    setRecoveryMessage("Your password has been updated. Signing you in…");
    router.push("/chat");
  }

  // NOTE: "Continue with Google" is hidden while the Google provider is
  // disabled in Supabase (signInWithOAuth returns 400 "Unsupported
  // provider"). To bring it back once the provider is enabled in the
  // Supabase dashboard (needs the Google Cloud Console OAuth client),
  // re-add the handleGoogleSignIn handler and the button below.

  async function handleForgotPassword() {
    // No busy guard here meant a double-click sent two reset emails.
    if (resetBusy) return;
    setMessage("");

    if (!email.trim()) {
      setMessage("Enter your email above first, then tap Forgot password.");
      return;
    }

    if (!supabase) {
      setMessage(NOT_CONFIGURED_MESSAGE);
      return;
    }

    setResetBusy(true);

    try {
      const { error } = await supabase.auth.resetPasswordForEmail(
        email.trim(),
        {
          redirectTo: `${window.location.origin}/auth`,
        }
      );

      if (error) {
        setMessage(friendlyAuthError(error));
        return;
      }

      setMessage(
        "If an account exists for that email, a password reset link is on its way."
      );
    } finally {
      setResetBusy(false);
    }
  }

  // A signed-in visitor must never see the sign-in form: the redirect
  // above runs in an effect, so without a render guard the full form
  // flashes first (audit A5 item 25). While the session is still
  // being checked we show a neutral loading state instead of the
  // form — the check is timeout-bounded in AuthProvider, so this
  // cannot hang. Recovery sessions stay: they need the
  // set-a-new-password form on this page.
  if (!isRecovery && (authLoading || user)) {
    return (
      <main className="relative flex min-h-screen items-center justify-center overflow-hidden bg-[#080808] text-white">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 overflow-hidden"
        >
          <div className="absolute -left-40 -top-40 h-[450px] w-[450px] rounded-full bg-[#c9a44c]/[0.08] blur-[130px]" />
        </div>
        <p className="relative text-sm text-white/55" role="status">
          {authLoading
            ? "Checking your session…"
            : "You're already signed in — taking you back…"}
        </p>
      </main>
    );
  }

  return (
    <main className="relative min-h-screen overflow-hidden bg-[#080808] text-white">
      {/* Background glow */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 overflow-hidden"
      >
        <div className="absolute -left-40 -top-40 h-[450px] w-[450px] rounded-full bg-[#c9a44c]/[0.08] blur-[130px]" />
        <div className="absolute -bottom-48 -right-40 h-[500px] w-[500px] rounded-full bg-[#c9a44c]/[0.06] blur-[140px]" />
        <div className="absolute inset-0 bg-[radial-gradient(circle_at_center,transparent_0%,#080808_75%)]" />
      </div>

      {/* Header */}
      <header className="relative z-10 flex h-20 items-center justify-between px-5 sm:px-10 lg:px-16">
        <Link
          href="/"
          className="group inline-flex items-center gap-3"
          aria-label="ANVIX AI home"
        >
          <span className="relative flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-[#c9a44c]/30 bg-[#c9a44c]/10">
            <Image
              src="/logo.png"
              alt="ANVIX AI logo"
              fill
              priority
              sizes="40px"
              className="object-contain p-1"
            />
          </span>

          <span className="text-lg font-semibold tracking-[0.16em]">
            ANVIX<span className="text-[#d4b35e]"> AI</span>
          </span>
        </Link>

        <div className="flex items-center gap-4 sm:gap-6">
          <Link
            href="/pricing"
            className="text-sm font-medium text-[#d4b35e] transition hover:text-[#f0d98d]"
          >
            Pricing
          </Link>

          <Link
            href="/"
            className="inline-flex items-center gap-2 text-sm text-white/55 transition hover:text-white"
          >
            <ArrowLeft size={16} />
            <span className="hidden sm:inline">Back to home</span>
            <span className="sm:hidden">Home</span>
          </Link>
        </div>
      </header>

      {/* Main */}
      <section className="relative z-10 flex min-h-[calc(100vh-80px)] items-center justify-center px-4 pb-12 pt-4 sm:px-6">
        <div className="grid w-full max-w-5xl overflow-hidden rounded-3xl border border-white/[0.09] bg-[#101010]/90 shadow-[0_25px_100px_rgba(0,0,0,0.45)] backdrop-blur-xl lg:grid-cols-[1fr_0.95fr]">

          {/* Left panel */}
          <aside className="relative hidden flex-col justify-between overflow-hidden border-r border-white/[0.08] bg-[#0d0d0d] p-10 lg:flex xl:p-12">
            <div
              aria-hidden="true"
              className="absolute -right-24 top-20 h-72 w-72 rounded-full border border-[#d4b35e]/10"
            />
            <div
              aria-hidden="true"
              className="absolute -right-12 top-32 h-48 w-48 rounded-full border border-[#d4b35e]/10"
            />
            <div
              aria-hidden="true"
              className="absolute bottom-20 left-10 h-64 w-64 rounded-full bg-[#c9a44c]/[0.06] blur-[90px]"
            />

            <div className="relative">
              <div className="mb-8 inline-flex items-center gap-2 rounded-full border border-[#d4b35e]/20 bg-[#d4b35e]/[0.07] px-3 py-1.5 text-xs text-[#dfc477]">
                <Sparkles size={14} />
                Your AI workspace
              </div>

              <h1 className="max-w-md text-4xl font-semibold leading-[1.2] tracking-tight xl:text-5xl">
                Think bigger.
                <br />
                Build with
                <br />
                <span className="bg-gradient-to-r from-[#f2df9c] via-[#d4b35e] to-[#a88330] bg-clip-text text-transparent">
                  intelligence.
                </span>
              </h1>

              <p className="mt-6 max-w-sm text-sm leading-7 text-white/45">
                Explore AI models, work on ideas, and bring your projects
                together in one thoughtfully designed workspace.
              </p>

              {/* AI Models */}
              <div className="mt-8 space-y-3">
                <p className="text-xs font-semibold uppercase tracking-[0.18em] text-white/35">
                  Explore our AI models
                </p>

                {/* Default model — available after sign-in */}
                <div className="rounded-xl border border-[#d4b35e]/20 bg-[#d4b35e]/[0.06] p-4">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2">
                      <Zap size={16} className="text-[#dfc477]" />
                      <span className="text-sm font-medium text-white">
                        Gemini 3.5 Flash-Lite
                      </span>
                    </div>

                    <span className="shrink-0 rounded-full bg-emerald-400/10 px-2 py-1 text-[10px] font-medium text-emerald-300">
                      Included
                    </span>
                  </div>

                  <p className="mt-2 text-xs leading-5 text-white/45">
                    Sign in to start chatting — your chats sync to your
                    account.
                  </p>
                </div>

                {/* Other models */}
                <div className="rounded-xl border border-white/[0.08] bg-white/[0.025] p-4">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2">
                      <BrainCircuit
                        size={16}
                        className="text-[#d4b35e]"
                      />
                      <span className="text-sm font-medium text-white">
                        More AI models
                      </span>
                    </div>

                    <LockKeyhole
                      size={15}
                      className="text-[#d4b35e]"
                    />
                  </div>

                  <p className="mt-2 text-xs leading-5 text-white/45">
                    More models arrive as providers are connected.
                    For now, signing up saves your workspace and
                    syncs your projects across devices.
                  </p>
                </div>

                <Link
                  href="/pricing"
                  className="group inline-flex items-center gap-2 pt-1 text-sm font-medium text-[#d4b35e] transition hover:text-[#f0d98d]"
                >
                  Explore plans and pricing
                  <ArrowRight
                    size={16}
                    className="transition-transform group-hover:translate-x-1"
                  />
                </Link>
              </div>
            </div>

            {/* Workspace card */}
            <div className="relative mt-10 rounded-2xl border border-white/[0.08] bg-white/[0.025] p-5">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#d4b35e]/10 text-[#dfc477]">
                  <LockKeyhole size={19} />
                </div>

                <div>
                  <p className="text-sm font-medium">
                    Your workspace, your way
                  </p>
                  <p className="mt-1 text-xs text-white/40">
                    Sign in to access your account.
                  </p>
                </div>
              </div>
            </div>

            <p className="relative mt-8 text-xs text-white/25">
              © {new Date().getFullYear()} ANVIX AI
            </p>
          </aside>

          {/* Right panel */}
          <div className="flex items-center justify-center p-5 sm:p-9 lg:p-10 xl:p-12">
            <div className="w-full max-w-md">

              {/* Mobile brand */}
              <div className="mb-8 flex items-center gap-3 lg:hidden">
                <span className="relative h-9 w-9 shrink-0 overflow-hidden rounded-lg">
                  <Image
                    src="/logo.png"
                    alt="ANVIX AI logo"
                    fill
                    priority
                    sizes="36px"
                    className="object-contain"
                  />
                </span>

                <span className="text-sm font-semibold tracking-[0.16em]">
                  ANVIX AI
                </span>
              </div>

              <div className="mb-8">
                <p className="mb-3 text-xs font-medium uppercase tracking-[0.2em] text-[#d4b35e]">
                  {isRecovery
                    ? "Reset password"
                    : isSignup
                      ? "Get started"
                      : "Welcome back"}
                </p>

                <h2 className="text-3xl font-semibold tracking-tight sm:text-4xl">
                  {isRecovery
                    ? "Set a new password"
                    : isSignup
                      ? "Create your account"
                      : "Sign in to ANVIX"}
                </h2>

                <p className="mt-3 text-sm leading-6 text-white/45">
                  {isRecovery
                    ? "You opened a password-reset link — choose a new password for your account."
                    : isSignup
                      ? "Create an account to explore your AI workspace."
                      : "Enter your details to continue to your workspace."}
                </p>
              </div>

              {accountDeleted && (
                <div
                  role="status"
                  className="mb-6 rounded-xl border border-white/10 bg-white/[0.03] px-4 py-3 text-sm leading-5 text-white/70"
                >
                  Your account was deleted.
                </div>
              )}

              {isRecovery ? (
                <form onSubmit={handleRecoverySubmit} className="space-y-5">
                  <div>
                    <label
                      htmlFor="newPassword"
                      className="mb-2 block text-sm font-medium text-white/75"
                    >
                      New password
                    </label>

                    <div className="relative">
                      <LockKeyhole
                        size={18}
                        className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-white/30"
                      />

                      <input
                        id="newPassword"
                        type={showNewPassword ? "text" : "password"}
                        autoComplete="new-password"
                        placeholder="At least 8 characters"
                        value={newPassword}
                        onChange={(e) => setNewPassword(e.target.value)}
                        required
                        minLength={8}
                        className="h-12 w-full rounded-xl border border-white/10 bg-white/[0.035] pl-11 pr-12 text-sm text-white outline-none transition placeholder:text-white/25 focus:border-[#d4b35e]/60 focus:bg-white/[0.05] focus:ring-2 focus:ring-[#d4b35e]/10"
                      />

                      <button
                        type="button"
                        onClick={() =>
                          setShowNewPassword((current) => !current)
                        }
                        aria-label={
                          showNewPassword
                            ? "Hide password"
                            : "Show password"
                        }
                        className="absolute right-3 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-lg text-white/35 transition hover:bg-white/5 hover:text-white"
                      >
                        {showNewPassword ? (
                          <EyeOff size={17} />
                        ) : (
                          <Eye size={17} />
                        )}
                      </button>
                    </div>

                    <p className="mt-2 text-xs text-white/35">
                      Use at least 8 characters.
                    </p>
                  </div>

                  <div>
                    <label
                      htmlFor="confirmPassword"
                      className="mb-2 block text-sm font-medium text-white/75"
                    >
                      Confirm new password
                    </label>

                    <div className="relative">
                      <LockKeyhole
                        size={18}
                        className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-white/30"
                      />

                      <input
                        id="confirmPassword"
                        type={showNewPassword ? "text" : "password"}
                        autoComplete="new-password"
                        placeholder="Type the new password again"
                        value={confirmPassword}
                        onChange={(e) => setConfirmPassword(e.target.value)}
                        required
                        minLength={8}
                        className="h-12 w-full rounded-xl border border-white/10 bg-white/[0.035] pl-11 pr-4 text-sm text-white outline-none transition placeholder:text-white/25 focus:border-[#d4b35e]/60 focus:bg-white/[0.05] focus:ring-2 focus:ring-[#d4b35e]/10"
                      />
                    </div>
                  </div>

                  {recoveryMessage && (
                    <div
                      role="status"
                      className="rounded-xl border border-amber-400/20 bg-amber-400/[0.06] px-4 py-3 text-sm leading-5 text-amber-200/90"
                    >
                      {recoveryMessage}
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={recoverySubmitting}
                    className="group flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#d4b35e] to-[#c6a34a] text-sm font-semibold text-black shadow-lg shadow-[#c9a44c]/10 transition hover:brightness-110 active:scale-[0.99] disabled:cursor-wait disabled:opacity-70"
                  >
                    {recoverySubmitting
                      ? "Please wait…"
                      : "Update password"}

                    <ArrowRight
                      size={17}
                      className="transition-transform group-hover:translate-x-1"
                    />
                  </button>
                </form>
              ) : (
                <>

              {/* Mode selector */}
              <div className="mb-7 grid grid-cols-2 rounded-xl border border-white/[0.07] bg-black/30 p-1">
                <button
                  type="button"
                  onClick={() => switchMode("signin")}
                  className={`rounded-lg py-2.5 text-sm font-medium transition ${
                    !isSignup
                      ? "bg-[#d4b35e] text-black shadow-lg shadow-[#d4b35e]/10"
                      : "text-white/45 hover:text-white"
                  }`}
                >
                  Sign In
                </button>

                <button
                  type="button"
                  onClick={() => switchMode("signup")}
                  className={`rounded-lg py-2.5 text-sm font-medium transition ${
                    isSignup
                      ? "bg-[#d4b35e] text-black shadow-lg shadow-[#d4b35e]/10"
                      : "text-white/45 hover:text-white"
                  }`}
                >
                  Sign Up
                </button>
              </div>

              {/* Google sign-in hidden: provider disabled in Supabase —
                  see the note above handleForgotPassword. */}

              {/* Form */}
              <form onSubmit={handleSubmit} className="space-y-5">
                {isSignup && (
                  <div>
                    <label
                      htmlFor="fullName"
                      className="mb-2 block text-sm font-medium text-white/75"
                    >
                      Full name
                    </label>

                    <div className="relative">
                      <UserRound
                        size={18}
                        className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-white/30"
                      />

                      <input
                        id="fullName"
                        type="text"
                        autoComplete="name"
                        placeholder="Your full name"
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        required
                        minLength={2}
                        className="h-12 w-full rounded-xl border border-white/10 bg-white/[0.035] pl-11 pr-4 text-sm text-white outline-none transition placeholder:text-white/25 focus:border-[#d4b35e]/60 focus:bg-white/[0.05] focus:ring-2 focus:ring-[#d4b35e]/10"
                      />
                    </div>
                  </div>
                )}

                <div>
                  <label
                    htmlFor="email"
                    className="mb-2 block text-sm font-medium text-white/75"
                  >
                    Email address
                  </label>

                  <div className="relative">
                    <Mail
                      size={18}
                      className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-white/30"
                    />

                    <input
                      id="email"
                      type="email"
                      autoComplete="email"
                      placeholder="you@example.com"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      required
                      className="h-12 w-full rounded-xl border border-white/10 bg-white/[0.035] pl-11 pr-4 text-sm text-white outline-none transition placeholder:text-white/25 focus:border-[#d4b35e]/60 focus:bg-white/[0.05] focus:ring-2 focus:ring-[#d4b35e]/10"
                    />
                  </div>
                </div>

                <div>
                  <div className="mb-2 flex items-center justify-between gap-3">
                    <label
                      htmlFor="password"
                      className="text-sm font-medium text-white/75"
                    >
                      Password
                    </label>

                    {!isSignup && (
                      <button
                        type="button"
                        onClick={handleForgotPassword}
                        disabled={resetBusy}
                        className="text-xs text-[#d4b35e] transition hover:text-[#f0d98d] disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        {resetBusy ? "Sending…" : "Forgot password?"}
                      </button>
                    )}
                  </div>

                  <div className="relative">
                    <LockKeyhole
                      size={18}
                      className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-white/30"
                    />

                    <input
                      id="password"
                      type={showPassword ? "text" : "password"}
                      autoComplete={
                        isSignup ? "new-password" : "current-password"
                      }
                      placeholder="Enter your password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      required
                      minLength={8}
                      className="h-12 w-full rounded-xl border border-white/10 bg-white/[0.035] pl-11 pr-12 text-sm text-white outline-none transition placeholder:text-white/25 focus:border-[#d4b35e]/60 focus:bg-white/[0.05] focus:ring-2 focus:ring-[#d4b35e]/10"
                    />

                    <button
                      type="button"
                      onClick={() =>
                        setShowPassword((current) => !current)
                      }
                      aria-label={
                        showPassword ? "Hide password" : "Show password"
                      }
                      className="absolute right-3 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-lg text-white/35 transition hover:bg-white/5 hover:text-white"
                    >
                      {showPassword ? (
                        <EyeOff size={17} />
                      ) : (
                        <Eye size={17} />
                      )}
                    </button>
                  </div>

                  {isSignup && (
                    <p className="mt-2 text-xs text-white/35">
                      Use at least 8 characters.
                    </p>
                  )}
                </div>

                {isSignup && (
                  <label className="flex cursor-pointer items-start gap-3 text-xs leading-5 text-white/45">
                    <input
                      type="checkbox"
                      checked={acceptedTerms}
                      onChange={(e) =>
                        setAcceptedTerms(e.target.checked)
                      }
                      className="mt-1 h-4 w-4 shrink-0 accent-[#d4b35e]"
                    />

                    <span>
                      I agree to the{" "}
                      <Link
                        href="/terms"
                        className="text-[#d4b35e] hover:underline"
                      >
                        Terms of Service
                      </Link>{" "}
                      and{" "}
                      <Link
                        href="/privacy"
                        className="text-[#d4b35e] hover:underline"
                      >
                        Privacy Policy
                      </Link>
                      .
                    </span>
                  </label>
                )}

                {message && (
                  <div
                    role="status"
                    className="rounded-xl border border-amber-400/20 bg-amber-400/[0.06] px-4 py-3 text-sm leading-5 text-amber-200/90"
                  >
                    {message}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={submitting}
                  className="group flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#d4b35e] to-[#c6a34a] text-sm font-semibold text-black shadow-lg shadow-[#c9a44c]/10 transition hover:brightness-110 active:scale-[0.99] disabled:cursor-wait disabled:opacity-70"
                >
                  {submitting
                    ? "Please wait…"
                    : isSignup
                      ? "Create account"
                      : "Sign in"}

                  <ArrowRight
                    size={17}
                    className="transition-transform group-hover:translate-x-1"
                  />
                </button>
              </form>

              {/* Account switch — the "OR" divider above it renders
                  only when a social button follows it (see
                  hasSocialSignIn); with none present it renders
                  nothing, so this keeps its own top margin. */}
              {hasSocialSignIn && (
                <div className="my-6 flex items-center gap-3">
                  <div className="h-px flex-1 bg-white/[0.08]" />
                  <span className="text-xs text-white/25">OR</span>
                  <div className="h-px flex-1 bg-white/[0.08]" />
                </div>
              )}

              <p className="mt-6 text-center text-sm text-white/45">
                {isSignup
                  ? "Already have an account?"
                  : "New to ANVIX AI?"}{" "}

                <button
                  type="button"
                  onClick={() =>
                    switchMode(isSignup ? "signin" : "signup")
                  }
                  className="font-medium text-[#d4b35e] transition hover:text-[#f0d98d]"
                >
                  {isSignup ? "Sign in" : "Create an account"}
                </button>
              </p>
                </>
              )}

              {/* Pricing CTA */}
              <div className="mt-5 text-center">
                <Link
                  href="/pricing"
                  className="inline-flex items-center gap-2 text-sm text-white/45 transition hover:text-[#d4b35e]"
                >
                  View ANVIX AI plans
                  <ArrowRight size={15} />
                </Link>
              </div>

              {/* Secure access */}
              <div className="mt-8 flex items-center justify-center gap-2 text-xs text-white/25">
                <CheckCircle2 size={14} />
                <span>Secure account access</span>
              </div>
            </div>
          </div>
        </div>
      </section>
    </main>
  );
}