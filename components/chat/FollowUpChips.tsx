"use client";

import { Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";

/**
 * Follow-up suggestion chips (Wave 2, persisted in I3).
 *
 * On-demand only: nothing is fetched until the user taps
 * "Suggest follow-ups". While loading, three pulsing placeholder
 * chips; on success, three chips — a tap sends that prompt through
 * the normal send path. Renders under the LAST assistant message
 * only.
 *
 * Persisted: the suggestions live on the message object
 * (`message.followUps`, migration 0036) and survive reload — the
 * old session-only copy ("Suggestions are for this session only…")
 * was removed in I3 because it is no longer true. An empty model
 * result is never stored, so the button stays for a retry; the
 * `[]` branch below is defensive only (ChatLayout never passes it).
 */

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
    // nothing usable. Defensive only — ChatLayout never stores an
    // empty result, so this branch is normally unreachable.
    if (followUps.length === 0) return null;
    return (
      <div className="mt-3 flex flex-wrap gap-2">
        {followUps.map((followUp) => (
          <Button variant="outline" size="sm"
            key={followUp}
            type="button"
            onClick={() => onFollowUp(followUp)}
            className="rounded-full"
          >
            {followUp}
          </Button>
        ))}
      </div>
    );
  }

  return (
    <Button variant="secondary" size="sm"
      type="button"
      onClick={onRequest}
      className="mt-3 rounded-full"
    >
      <Sparkles className="h-3.5 w-3.5 text-gold/80" aria-hidden="true" />
      Suggest follow-ups
    </Button>
  );
}
