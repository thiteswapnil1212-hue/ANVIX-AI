
"use client";

import { ArrowRight, Loader2 } from "lucide-react";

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
    : "hover:bg-[#E5C158] hover:shadow-[0_0_30px_rgba(212,175,55,0.28)] active:scale-[0.98]";

  return (
    <button
      type="button"
      onClick={onClick}
      disabled={isDisabled}
      aria-busy={loading}
      className={`
        group relative mt-6 flex min-h-14 w-full
        items-center justify-center gap-2.5
        overflow-hidden rounded-2xl
        border border-[#F3D878]/40
        bg-[#D4AF37] px-6 py-4
        font-semibold text-black
        shadow-[0_6px_24px_rgba(212,175,55,0.12)]
        transition-[transform,background-color,box-shadow]
        duration-200
        ${interactiveClasses}
        focus-visible:outline-none
        focus-visible:ring-2
        focus-visible:ring-[#F3D878]
        focus-visible:ring-offset-2
        focus-visible:ring-offset-[#09090B]
        disabled:cursor-not-allowed
        disabled:border-zinc-800
        disabled:bg-zinc-800
        disabled:text-zinc-500
        disabled:shadow-none
        disabled:active:scale-100
        motion-reduce:transition-none
      `}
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
              strokeWidth={2}
            />
            <span>Generating...</span>
          </>
        ) : (
          <>
            <span>Generate App</span>
            <ArrowRight
              aria-hidden="true"
              className={`
                h-5 w-5
                transition-transform duration-200
                ${isDisabled ? "" : "group-hover:translate-x-1"}
                motion-reduce:transition-none
              `}
              strokeWidth={2}
            />
          </>
        )}
      </span>

      {/* Announce only the loading state */}
      {loading && (
        <span className="sr-only" role="status" aria-live="polite">
          App generation is in progress.
        </span>
      )}
    </button>
  );
}