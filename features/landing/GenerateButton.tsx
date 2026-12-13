
"use client";

import { ArrowRight, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";

interface GenerateButtonProps {
  onClick?: () => void;
  loading?: boolean;
  disabled?: boolean;
}

export default function GenerateButton({
  onClick,
  loading = false,
  disabled = false,
}: GenerateButtonProps) {
  const isDisabled = loading || disabled;

  // F-P2-6: the disabled state used to be the same gold button at
  // 55% opacity — it still read as enabled (gold = the brand's
  // "go" colour, and the audit called it out live). Disabled is now
  // unmistakably not-gold: flat zinc, muted text, no glow, no
  // hover/active response at all. Hover classes are gated in JS,
  // not left to Tailwind variant ordering, so a hovered disabled
  // button can never turn gold again.
  const interactiveClasses = isDisabled
    ? ""
    : "hover:bg-gold-hover active:scale-[0.98]";

  return (
    <Button size="lg"
      type="button"
      onClick={onClick}
      disabled={isDisabled}
      aria-busy={loading}
      className={`group relative mt-6 min-h-14 w-full gap-2.5 overflow-hidden rounded-card border-gold-hover/40 px-6 py-4 font-semibold shadow-card ${interactiveClasses} disabled:border-zinc-800 disabled:bg-zinc-800 disabled:text-zinc-400 disabled:shadow-none`}
    >
      {/* Subtle shimmer */}
      {!isDisabled && (
        <span
          aria-hidden="true"
          className="
            pointer-events-none absolute inset-0
            -translate-x-full
            bg-gradient-to-r
            from-transparent via-white/25 to-transparent
            transition-transform duration-700
            group-hover:translate-x-full
            motion-reduce:hidden
          "
        />
      )}

      <span className="relative z-10 inline-flex items-center justify-center gap-2.5">
        {loading ? (
          <>
            <Loader2
              aria-hidden="true"
              className="h-5 w-5 animate-spin motion-reduce:animate-none"
              strokeWidth={1.8}
            />
            <span>Generating...</span>
          </>
        ) : (
          <>
            <span>Create it</span>
            <ArrowRight
              aria-hidden="true"
              className={`
                h-5 w-5
                transition-transform duration-200
                ${isDisabled ? "" : "group-hover/button:translate-x-1"}
                motion-reduce:transition-none
              `}
              strokeWidth={1.8}
            />
          </>
        )}
      </span>

      {/* Announce only the loading state */}
      {loading && (
        <span className="sr-only" role="status" aria-live="polite">
          ANVIX is making your first version.
        </span>
      )}
    </Button>
  );
}