"use client";

import { Sparkles } from "lucide-react";

/**
 * Follow-up suggestion chips (Wave 2).
 *
 * On-demand only: nothing is fetched until the user taps
 * "Suggest follow-ups". While loading, three pulsing placeholder
 * chips; on an empty result the button quietly disappears (no
 * error toast for a nice-to-have); on success, three chips — a tap
 * sends that prompt through the normal send path. Renders under
 * the LAST assistant message only.
 *
 * Session-only: the suggestions live in ChatLayout state and are
 * never saved or synced, so a reload drops them. The UI says so
 * under the button and under the chips (audit A5 item 28).
 */

// Visible wherever the chips (or their button) show, so the user
// knows a reload drops them.
const SESSION_ONLY_COPY =
  "Suggestions are for this session only — they don't carry over after a reload.";

interface FollowUpChipsProps {
  /** null = not requested yet; [] = requested, nothing came back. */
  followUps: string[] | null;
  loading: boolean;
  onRequest: () => void;
  onFollowUp: (text: string) => void;
}

export default function FollowUpChips({
  followUps,
  loading,
  onRequest,
  onFollowUp,
}: FollowUpChipsProps) {
  if (loading) {
    return (
      <div
        className="mt-3 flex flex-wrap gap-2"
        role="status"
        aria-label="Suggesting follow-ups"
      >
        {[0, 1, 2].map((index) => (
          <span
            key={index}
            aria-hidden="true"
            className="h-8 w-28 animate-pulse rounded-full border border-white/[0.08] bg-white/[0.04]"
          />
        ))}
      </div>
    );
  }

  if (followUps !== null) {
    // Requested: chips, or nothing at all when the model returned
    // nothing usable. The button does not come back — re-tapping
    // would spend another Gemini call for the same answer.
    if (followUps.length === 0) return null;
    return (
      <>
        <div className="mt-3 flex flex-wrap gap-2">
          {followUps.map((followUp) => (
            <button
              key={followUp}
              type="button"
              onClick={() => onFollowUp(followUp)}
              className="
                inline-flex min-h-8 items-center rounded-full
                border border-[#D4AF37]/25 bg-[#D4AF37]/[0.06]
                px-3 py-1.5 text-left text-[13px] text-[#E9C96B]
                transition-colors hover:border-[#D4AF37]/50
                hover:bg-[#D4AF37]/[0.12]
                focus-visible:outline-none focus-visible:ring-2
                focus-visible:ring-[#D4AF37]/60
              "
            >
              {followUp}
            </button>
          ))}
        </div>
        <p className="mt-2 text-[11px] leading-4 text-zinc-600">
          {SESSION_ONLY_COPY}
        </p>
      </>
    );
  }

  return (
    <>
      <button
        type="button"
        onClick={onRequest}
        className="
          mt-3 inline-flex min-h-8 items-center gap-1.5
          rounded-full border border-white/[0.08] bg-white/[0.03]
          px-3 py-1.5 text-[13px] text-zinc-400
          transition-colors hover:border-[#D4AF37]/30 hover:text-zinc-200
          focus-visible:outline-none focus-visible:ring-2
          focus-visible:ring-[#D4AF37]/60
        "
      >
        <Sparkles className="h-3.5 w-3.5 text-[#D4AF37]/80" aria-hidden="true" />
        Suggest follow-ups
      </button>
      <p className="mt-2 text-[11px] leading-4 text-zinc-600">
        {SESSION_ONLY_COPY}
      </p>
    </>
  );
}
