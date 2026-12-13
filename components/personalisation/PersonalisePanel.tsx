"use client";

import { useCallback, useRef, useState } from "react";
import { Sparkles, X } from "lucide-react";
import { useAuth } from "@/components/auth/AuthProvider";
import {
  cleanInterestLabel,
  dedupeSubsumedLabels,
  normalizeInterestLabels,
} from "@/lib/personalisation";
import {
  clearCachedInferredLabels,
  clearPersonalisationData,
  readCachedInferredLabels,
  setPersonalisationUserId,
} from "@/lib/personalisation-profile";
import { banditRankingOn } from "@/lib/ranking-bandit";
import {
  clearSignalStore,
  readSignalStore,
  setSignalStoreUserId,
  topTopicLabels,
} from "@/lib/personalisation-signals";
import { updateProfilePersonalisation } from "@/lib/supabase/cloud";
import { Button } from "@/components/ui/button";
import { useFocusTrap } from "@/hooks/use-focus-trap";

/**
 * Personalise panel (P2 + P3) — TRANSPARENCY ONLY.
 *
 * It shows the user's OWN inferred labels ("why am I seeing
 * this") — the local topic labels from taps + chats, and (P3) the
 * model-inferred labels from the profile row, shown in their own
 * labelled section. There are NO forms, NO free-text interest
 * entry, NO questions: the only action is Clear, which wipes the
 * local signal store, the cached inferred labels, AND the profile
 * columns (tolerantly — before the 0022 live apply the profile
 * part is a silent no-op). Small and dismissible: Esc, the ×, or
 * tapping outside closes it.
 */

interface PersonalisePanelProps {
  open: boolean;
  onClose: () => void;
  /**
   * P1-4: fired after Clear wipes the store/cache/profile, so the
   * owner can re-rank the on-screen chips immediately — otherwise
   * the panel says "suggestions start fresh" while the home chips
   * keep the old personalised order until the next tap/send/reload.
   */
  onClear?: () => void;
  /**
   * F-P1-1: loaded chat count from ChatLayout (via ChatSidebar).
   * 0 = the list fetch resolved with no chats — the stored labels
   * are stale (they survive chat deletion until the next inference
   * run or a manual Clear), so the panel shows the "Nothing
   * inferred yet" fallback instead of listing them. Undefined =
   * unknown (still loading, or a caller that does not pass it) —
   * the panel renders labels as before. `hasSignals` / Clear are
   * untouched: Clear stays available to purge the stale labels.
   */
  chatCount?: number;
  /**
   * UX item 6: the panel is sized to the sidebar that opened it
   * (desktop w-56 / lg:w-64, mobile drawer w-72) instead of a
   * fixed 340px that overlapped the main area. In the 68px
   * collapsed rail there is no sidebar width to fit, so the
   * panel keeps a readable modal width there.
   */
  sidebarCollapsed?: boolean;
}

export default function PersonalisePanel({
  open,
  onClose,
  onClear,
  chatCount,
  sidebarCollapsed = false,
}: PersonalisePanelProps) {
  const [cleared, setCleared] = useState(false);
  const { user } = useAuth();

  // Per-user personalisation (defense in depth — ChatLayout binds
  // first, but this panel reads the cache + store directly): bind
  // both to this user before any read below, so a stale bind can
  // never show another user's labels here.
  setPersonalisationUserId(user?.id ?? null);
  setSignalStoreUserId(user?.id ?? null);

  // Every close path goes through here so the "Cleared" note resets
  // for the next open.
  const handleClose = useCallback(() => {
    setCleared(false);
    onClose();
  }, [onClose]);

  // H-29: aria-modal now actually traps Tab (shared hook);
  // Escape closes and focus returns to the opener.
  const dialogRef = useRef<HTMLDivElement | null>(null);
  useFocusTrap({ containerRef: dialogRef, active: open, onEscape: handleClose });

  if (!open) return null;

  // The store is read fresh on every render while the panel is open
  // — a pure localStorage read, never an effect (loading it in an
  // effect trips react-hooks/set-state-in-effect). Clear re-renders
  // via setCleared, so the next render already reads the wiped
  // store. readSignalStore guards SSR itself; the early return
  // above means a closed panel never reads at all. The inferred
  // labels come from the same cache the ranking reads (refreshed
  // from the profile row when chat loads, and by the background
  // trigger when a fresh run lands).
  const store = readSignalStore();
  const labels = topTopicLabels(store);
  // Q3 (G6): the cached inferred labels pre-date the Q2-5
  // generic-word filter, so run them through the SAME shared filter
  // before rendering — `cleanInterestLabel` per label, then dedupe
  // (the exact shape `mergeInferredLabels` uses for ranking), so
  // stale filler labels like "one" / "reply" never show as topics.
  // All-filler labels drop out; a mixed label keeps only its
  // content words. A4 item 11: a label subsumed by a longer one
  // ("cycles" under "pomodoro cycles") is dropped as well, so the
  // panel never lists the same topic twice. Inference, counting
  // and Clear are untouched — the next inference run self-heals
  // the stored labels anyway.
  // `hasSignals` still counts the raw cache, so Clear stays
  // available to purge even an all-filler cache.
  const cachedInferredLabels = readCachedInferredLabels();
  const inferredLabels = dedupeSubsumedLabels(
    normalizeInterestLabels(
      cachedInferredLabels.map((label) => cleanInterestLabel(label))
    )
  );
  // F-P1-1: a 0-chat account has no chats to infer from — the
  // labels above are stale stored values, not this account's
  // history. Hide BOTH label sections (model-inferred and local
  // topics) so the render below falls through to the "Nothing
  // inferred yet" fallback. The stored labels themselves are
  // untouched — the next inference run self-heals them, and
  // Clear below still purges them.
  const hasNoChats = chatCount === 0;
  const shownInferredLabels = hasNoChats ? [] : inferredLabels;
  const shownLabels = hasNoChats ? [] : labels;
  const hasSignals =
    cachedInferredLabels.length > 0 ||
    Object.keys(store.templateTaps).length > 0 ||
    Object.keys(store.topicHits).length > 0 ||
    Object.keys(store.dismissedIds ?? {}).length > 0 ||
    store.lastShownIds.length > 0;

  // RL P2: is the learned ranking actually on for this user right
  // now — the same predicate the home slate uses (kill-switch,
  // data gate, cohort), read from the same store. Below the gate
  // (or in the rules cohort) the line says OFF even though taps
  // are still being recorded underneath.
  const banditOn = banditRankingOn(
    user?.id ?? "",
    Object.values(store.armImpressions).reduce(
      (sum, entry) => sum + entry.count,
      0
    ),
    Object.values(store.templateTaps).reduce(
      (sum, entry) => sum + entry.count,
      0
    )
  );

  // Clear wipes everything personalisation knows: the local signal
  // store, the cached inferred labels, AND the profile columns
  // (tolerantly — before the 0022 live apply the profile part is a
  // silent no-op and the local clear still succeeds). Fire-and-
  // forget: the "Cleared" note shows immediately, never a spinner.
  const handleClear = () => {
    if (user) {
      void clearPersonalisationData(user.id, updateProfilePersonalisation);
    } else {
      clearSignalStore();
      clearCachedInferredLabels();
    }
    setCleared(true);
    // P1-4: the chips re-rank from the wiped store now, not on
    // the next tap/send/reload.
    onClear?.();
  };

  return (
    <div
      ref={dialogRef}
      className="fixed inset-0 z-[10000]"
      role="dialog"
      aria-modal="true"
      aria-label="Personalise"
    >
      <button
        type="button"
        aria-label="Close personalise panel"
        onClick={handleClose}
        className="absolute inset-0 h-full w-full cursor-default bg-black/60"
      />
      <div
        className={`
          absolute bottom-3 left-3
          max-h-[calc(100dvh-1.5rem)] overflow-y-auto
          rounded-xl border border-gold/20
          bg-surface-3 p-4
          shadow-popover
          ${
            sidebarCollapsed
              ? "w-[min(340px,calc(100vw-1.5rem))]"
              : // Sidebar widths (ChatLayout): drawer w-72,
                // desktop md:w-56, lg:w-64 — minus the 12px
                // inset on each side, so the panel never
                // extends past the sidebar into the main area.
                "w-[min(264px,calc(100vw-1.5rem))] md:w-[200px] lg:w-[232px]"
          }
        `}
      >
        <div className="flex items-start justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <Sparkles
              className="h-4 w-4 shrink-0 text-gold"
              aria-hidden="true"
            />
            <h2 className="text-sm font-semibold text-zinc-100">
              Why am I seeing this?
            </h2>
          </div>
          <Button variant="ghost" size="icon-sm"
            type="button"
            onClick={handleClose}
            aria-label="Close"
            title="Close"
            className="shrink-0 text-zinc-400 hover:bg-fill hover:text-zinc-200"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </Button>
        </div>

        <p className="mt-2 text-small text-zinc-300">
          Suggestions are ranked from what you&apos;ve tapped and talked
          about — never from a form. These are the topics picked up so
          far, in your own words:
        </p>

        {shownInferredLabels.length > 0 ? (
          <div className="mt-3">
            <p className="eyebrow text-zinc-400">
              Inferred from your chats
            </p>
            <ul
              className="mt-1.5 flex flex-wrap gap-1.5"
              aria-label="Model-inferred topics"
            >
              {shownInferredLabels.map((label) => (
                <li
                  key={label}
                  className="
                    rounded-full border border-gold/20
                    bg-gold/10 px-2.5 py-1
                    text-micro font-medium text-gold-hover
                  "
                >
                  {label}
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        {shownLabels.length > 0 ? (
          <ul className="mt-3 flex flex-wrap gap-1.5" aria-label="Inferred topics">
            {shownLabels.map((label) => (
              <li
                key={label}
                className="
                  rounded-full border border-gold/20
                  bg-gold/10 px-2.5 py-1
                  text-micro font-medium text-gold-hover
                "
              >
                {label}
              </li>
            ))}
          </ul>
        ) : shownInferredLabels.length === 0 ? (
          <p className="mt-3 rounded-lg border border-line bg-surface-2 px-3 py-2.5 text-small text-zinc-300">
            Nothing inferred yet — it learns as you chat.
          </p>
        ) : null}

        <p className="mt-3 text-micro text-zinc-400">
          Not interested in a suggestion? Tap its × and it sinks to
          the bottom — or out of the home chips entirely.
        </p>

        {/* RL P2: honest transparency — whether the learned ranking
            is actually on for this user (same predicate as the home
            slate), not just that taps are recorded. */}
        <p className="mt-3 text-micro text-zinc-400">
          {banditOn
            ? "Learning from your taps: ON — your most-tapped suggestions show first."
            : "Learning from your taps: OFF — ranking still uses the standard order."}
        </p>

        <div className="mt-4 flex items-center gap-2">
          <Button variant="outline" size="sm"
            type="button"
            onClick={handleClear}
            disabled={!hasSignals}
           
          >
            Clear suggestions data
          </Button>
          {cleared ? (
            <p className="text-micro text-zinc-400">
              Cleared — suggestions start fresh.
            </p>
          ) : !hasSignals ? (
            <p className="text-micro text-zinc-400">
              Nothing to clear yet.
            </p>
          ) : null}
        </div>
      </div>
    </div>
  );
}
