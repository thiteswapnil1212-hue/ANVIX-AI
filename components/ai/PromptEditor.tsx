
"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import dynamic from "next/dynamic";
import {
  Sparkles,
  Command,
  Check,
  Lightbulb,
  RotateCcw,
  WandSparkles,
  Store,
  Wallet,
  GraduationCap,
} from "lucide-react";

import GenerateButton from "@/features/landing/GenerateButton";
// Lazy (perf): both components are the only framer-motion import
// sites in the repo, and neither renders before the user clicks
// Generate (status renders null when idle; the result card only
// renders when result is non-null). Splitting them keeps
// framer-motion out of home's initial JS. ssr: false is legal here
// — this file is already a Client Component.
const GenerationStatus = dynamic(
  () => import("@/components/ai/GenerationStatus"),
  { ssr: false, loading: () => null }
);
const GenerationResultCard = dynamic(
  () => import("@/components/ai/GenerationResultCard"),
  { ssr: false, loading: () => null }
);
import ThinkingPanel from "@/components/ai/ThinkingPanel";
import { useAuth } from "@/components/auth/AuthProvider";
import {
  generateProject,
  type GenerateProjectResponse,
} from "@/lib/api/generate";
import { Button } from "@/components/ui/button";

const MAX_CHARS = 2000;

// A signed-out visitor's typed prompt, stashed before the trip to
// /auth: the landing unmounts on navigation, so useState alone loses
// it. Same per-tab sessionStorage handover as the landing → /generate
// prefill ("anvix.generatePrefill"); single-use, cleared on read
// (audit A5 item 24).
const PENDING_PROMPT_KEY = "anvix.landingPrompt";

type Status = "idle" | "loading" | "success" | "error";

const examples = [
  {
    title: "Page for my shop",
    icon: Store,
    description: "Show what you sell, with prices",
    prompt:
      "Make a simple page for my small shop: what we sell, prices, opening hours, our address, and a button to message us on WhatsApp. Keep it friendly and easy to read on a phone.",
  },
  {
    title: "Household expense tracker",
    icon: Wallet,
    description: "Keep track of monthly spending",
    prompt:
      "Make a simple household expense tracker where I can add what I spent, pick a category like groceries, travel, or bills, and see my total for the month at a glance.",
  },
  {
    title: "Study quiz",
    icon: GraduationCap,
    description: "Practise questions and check answers",
    prompt:
      "Make a friendly study quiz app where I can pick a topic, answer one question at a time, see right away if I was correct, and get my score at the end.",
  },
];

export default function PromptEditor() {
  const { user, loading: authLoading } = useAuth();
  const router = useRouter();
  const [prompt, setPrompt] = useState("");
  const [loading, setLoading] = useState(false);
  const [status, setStatus] = useState<Status>("idle");
  const [statusMessage, setStatusMessage] = useState("");
  const [statusDetail, setStatusDetail] = useState("");
  const [result, setResult] = useState<
    GenerateProjectResponse["result"] | null
  >(null);
  const [submittedPrompt, setSubmittedPrompt] = useState("");

  // Restore a prompt stashed before sign-in (see handleGenerate):
  // the visitor typed it, went to /auth, and came back to an empty
  // box before this fix. Cleared on read so a later visit starts
  // empty.
  useEffect(() => {
    try {
      const pending = sessionStorage.getItem(PENDING_PROMPT_KEY);
      if (pending) {
        sessionStorage.removeItem(PENDING_PROMPT_KEY);
        // eslint-disable-next-line react-hooks/set-state-in-effect -- browser storage is an external system that only exists after mount; lazy init would break hydration
        setPrompt(pending.slice(0, MAX_CHARS));
      }
    } catch {
      // Storage unavailable (private mode) — start with an empty prompt.
    }
  }, []);

  // Preload the lazy generator chunks on first interaction (focus or
  // first keystroke), never on mount — preloading on mount would
  // defeat the split. Fires once; the first Generate click then
  // finds the chunk already in cache.
  const generatorChunksPreloadedRef = useRef(false);
  function preloadGeneratorChunks() {
    if (generatorChunksPreloadedRef.current) return;
    generatorChunksPreloadedRef.current = true;
    void import("@/components/ai/GenerationStatus");
    void import("@/components/ai/GenerationResultCard");
  }

  const trimmedPrompt = prompt.trim();
  const remainingChars = MAX_CHARS - prompt.length;
  const progress = Math.min(
    (prompt.length / MAX_CHARS) * 100,
    100
  );

  function updatePrompt(value: string) {
    setPrompt(value.slice(0, MAX_CHARS));

    if (status !== "loading") {
      setStatus("idle");
      setStatusMessage("");
      setStatusDetail("");
      setResult(null);
    }
  }

  async function handleGenerate() {
    if (loading || authLoading) return;

    // No guest generation: a signed-out visitor goes to sign in
    // instead of burning shared quota anonymously. Stash the typed
    // prompt first — the landing unmounts on navigation, so without
    // the stash the prompt would be lost and the visitor would have
    // to retype it after sign-in.
    if (!user) {
      if (trimmedPrompt) {
        try {
          sessionStorage.setItem(PENDING_PROMPT_KEY, trimmedPrompt);
        } catch {
          // Storage unavailable — sign-in must still work; the prompt
          // is lost, but the visitor can retype it.
        }
      }
      router.push("/auth?next=/");
      return;
    }

    if (!trimmedPrompt) {
      setStatus("error");
      setStatusMessage("Your idea is missing.");
      setStatusDetail(
        "Describe what you want to build, then try again."
      );
      return;
    }

    setLoading(true);
    setStatus("loading");
    setStatusMessage("Making your first version...");
    setStatusDetail(
      "Organizing your idea, features, and technical direction."
    );
    setResult(null);

    try {
      const data = await generateProject(trimmedPrompt);

      setSubmittedPrompt(trimmedPrompt);
      setResult(data.result);
      setStatus("success");
      setStatusMessage("Your first version is ready.");
      setStatusDetail(
        "Review your product plan and refine your idea whenever you like."
      );
    } catch (error) {
      setStatus("error");
      setStatusMessage("We could not make that just now. Please try again.");
      setStatusDetail(
        error instanceof Error
          ? error.message
          : "Something went wrong. Please try again."
      );
    } finally {
      setLoading(false);
    }
  }

  function resetPrompt() {
    if (loading) return;

    setPrompt("");
    setStatus("idle");
    setStatusMessage("");
    setStatusDetail("");
    setResult(null);
  }

  return (
    <section
      className="
        relative isolate overflow-hidden
        rounded-card border border-line
        bg-surface
        shadow-modal
      "
    >
      {/* Ambient background */}
      <div
        aria-hidden="true"
        className="
          pointer-events-none absolute
          -right-32 -top-40 h-96 w-96
          rounded-full bg-gold/10
          blur-[100px]
        "
      />

      <div
        aria-hidden="true"
        className="
          pointer-events-none absolute
          -bottom-40 -left-32 h-72 w-72
          rounded-full bg-gold/10
          blur-[90px]
        "
      />

      <div className="relative p-5 sm:p-7 lg:p-8">
        {/* Header */}
        <div className="mb-7 flex items-start justify-between gap-4">
          <div className="flex min-w-0 items-start gap-3.5">
            <div
              className="
                flex h-11 w-11 shrink-0
                items-center justify-center
                rounded-card border
                border-gold/20
                bg-gold/10
                text-gold
                shadow-card
              "
            >
              <WandSparkles className="h-5 w-5" strokeWidth={1.8} />
            </div>

            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-lg font-semibold tracking-tight text-white sm:text-xl">
                  Describe your idea
                </h2>

                <span
                  className="
                    inline-flex items-center gap-1
                    rounded-full border
                    border-gold/20
                    bg-gold/10
                    px-2 py-0.5
                    text-xs font-medium
                    text-gold
                  "
                >
                  <Sparkles className="h-4 w-4" strokeWidth={1.8} />
                  AI powered
                </span>
              </div>

              <p className="mt-1.5 max-w-lg text-sm leading-6 text-zinc-400">
                Tell ANVIX what you would like, in plain words.
                It will make a first version you can change.
              </p>
            </div>
          </div>

          <div
            className="
              hidden shrink-0 items-center gap-2
              rounded-xl border border-line-soft
              bg-fill-soft px-3 py-2
              text-xs text-zinc-400 sm:flex
            "
          >
            <Sparkles className="h-4 w-4 text-gold" strokeWidth={1.8} />
            Gemini 3.5 Flash-Lite
          </div>
        </div>

        {/* Editor */}
        <div
          className="
            group overflow-hidden rounded-card
            border border-line
            bg-chat-canvas
            transition-all duration-200
            focus-within:border-gold/40
            focus-within:shadow-[0_0_0_3px_rgba(212,175,55,0.1)]
          "
        >
          <div className="flex items-center justify-between gap-3 border-b border-line-soft px-4 py-3 sm:px-5">
            <div className="flex items-center gap-2">
              <span className="h-2 w-2 rounded-full bg-gold" />
              <span className="text-xs font-medium text-zinc-400">
                Your idea
              </span>
            </div>

            <Button variant="ghost" size="xs"
              type="button"
              onClick={resetPrompt}
              disabled={loading || !prompt}
              className="text-xs text-zinc-400 hover:bg-fill hover:text-zinc-200"
            >
              <RotateCcw className="h-4 w-4" strokeWidth={1.8} />
              Clear
            </Button>
          </div>

          <textarea
            value={prompt}
            onChange={(event) => {
              preloadGeneratorChunks();
              updatePrompt(event.target.value);
            }}
            onFocus={preloadGeneratorChunks}
            onKeyDown={(event) => {
              if (
                event.key === "Enter" &&
                event.ctrlKey &&
                !event.shiftKey
              ) {
                event.preventDefault();
                handleGenerate();
              }
            }}
            rows={7}
            maxLength={MAX_CHARS}
            disabled={loading}
            placeholder={`What would you like to make?

For example: a page for my shop, a tracker for my expenses, or a quiz for my class...`}
            className="
              min-h-[210px] w-full resize-y
              bg-transparent px-4 py-5
              text-sm leading-7 text-zinc-100
              outline-none
              placeholder:text-zinc-400
              disabled:cursor-not-allowed
              disabled:opacity-50
              sm:min-h-[230px] sm:px-5
              sm:text-base
            "
            aria-label="Describe what you would like to make"
          />

          {/* Editor footer */}
          <div className="border-t border-line-soft px-4 py-3 sm:px-5">
            <div className="mb-3 h-1 overflow-hidden rounded-full bg-fill">
              <div
                className="
                  h-full rounded-full
                  bg-gradient-to-r
                  from-gold to-gold-hover
                  transition-[width] duration-200
                "
                style={{ width: `${progress}%` }}
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <span className="inline-flex items-center gap-2 text-xs text-zinc-400">
                <span className="flex items-center gap-1 rounded-lg border border-line-soft bg-fill px-1.5 py-1">
                  <Command className="h-4 w-4" strokeWidth={1.8} />
                  <span>Ctrl</span>
                </span>
                <span>+</span>
                <span className="rounded-lg border border-line-soft bg-fill px-1.5 py-1">
                  Enter
                </span>
                <span className="hidden sm:inline">
                  to generate
                </span>
              </span>

              <span
                className={`
                  text-xs tabular-nums
                  ${
                    remainingChars < 200
                      ? "text-amber-400"
                      : "text-zinc-400"
                  }
                `}
                aria-live="polite"
              >
                {prompt.length.toLocaleString()} / {MAX_CHARS}
              </span>
            </div>
          </div>
        </div>

        {/* Example prompts */}
        <div className="mt-6">
          <div className="mb-3 flex items-center gap-2">
            <Lightbulb className="h-4 w-4 text-gold" strokeWidth={1.8} />

            <p className="text-xs font-semibold uppercase tracking-[0.13em] text-zinc-400">
              Need inspiration?
            </p>
          </div>

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
            {examples.map((example) => {
              const active = prompt === example.prompt;

              return (
                <Button variant="outline"
                  key={example.title}
                  type="button"
                  disabled={loading}
                  onClick={() => updatePrompt(example.prompt)}
                  className={`group relative h-auto min-w-0 items-start justify-start gap-3 whitespace-normal rounded-xl border p-3.5 text-left ${
                      active
                        ? "border-gold/40 bg-gold/10 hover:bg-gold/10"
                        : "border-line-soft bg-fill-soft hover:border-gold/20 hover:bg-fill"
                    }`}
                >
                  <div
                    className="
                      mt-0.5 flex h-8 w-8 shrink-0
                      items-center justify-center
                      rounded-lg border
                      border-line-soft
                      bg-fill
                      text-zinc-400
                      transition
                      group-hover:text-gold
                    "
                  >
                    {active ? (
                      <Check className="h-4 w-4 text-gold" strokeWidth={1.8} />
                    ) : (
                      <example.icon className="h-4 w-4" strokeWidth={1.8} />
                    )}
                  </div>

                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium text-zinc-200">
                      {example.title}
                    </p>

                    <p className="mt-1 text-xs leading-5 text-zinc-400">
                      {example.description}
                    </p>
                  </div>
                </Button>
              );
            })}
          </div>
        </div>

        {/* Status */}
        <div className="mt-5">
          <GenerationStatus
            status={status}
            message={statusMessage}
            detail={statusDetail}
          />
        </div>

        {/* Progress — only while a generation is actually running. */}
        <ThinkingPanel active={loading} />

        {/* Result */}
        {result && (
          <div className="mt-6 animate-in fade-in slide-in-from-bottom-2 duration-300">
            <GenerationResultCard result={result} prompt={submittedPrompt} />
          </div>
        )}

        {/* Generate button */}
        <div className="mt-6">
          <GenerateButton
            onClick={handleGenerate}
            loading={loading}
            disabled={!trimmedPrompt || loading || authLoading}
          />
        </div>

        {/* Bottom note */}
        <p className="mt-4 text-center text-xs leading-5 text-zinc-400">
          <Sparkles className="mr-1 inline h-4 w-4 text-gold/70" strokeWidth={1.8} />
          Your words are the starting point. You can ask ANVIX
          to change anything after the first version.
        </p>
      </div>
    </section>
  );
}