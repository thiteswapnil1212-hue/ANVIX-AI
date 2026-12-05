"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronDown } from "lucide-react";
import AssistantAvatar, {
  AssistantIcon,
  NO_ASSISTANT_ICON,
  assistantIconForName,
} from "@/components/assistants/AssistantAvatar";
import {
  STARTER_ASSISTANTS,
  type AssistantRecord,
} from "@/lib/assistants";
import { splitSavedAssistants } from "@/lib/generated-assistants";
import { splitStartersByRelevance } from "@/lib/assistant-relevance";
import { freshRank } from "@/lib/personalisation";
import { mergeInferredLabels } from "@/lib/personalisation-inference";
import { readCachedInferredLabels } from "@/lib/personalisation-profile";
import {
  readSignalStore,
  recentTopicLabels,
  topTopicLabels,
} from "@/lib/personalisation-signals";

/**
 * Assistant picker (P2 rebuild) — replaces the native <select> that
 * used to sit in the composer. Same value encoding as the old select
 * ("none" / "saved:<id>" / "starter:<name>" / "manage"), so the
 * parent's selection handler is unchanged. Always visible in the
 * composer's control row; Manage goes to /assistants.
 */

interface AssistantPickerProps {
  value: string;
  savedAssistants: AssistantRecord[];
  signedIn: boolean;
  disabled: boolean;
  onSelect: (value: string) => void;
}

export default function AssistantPicker({
  value,
  savedAssistants,
  signedIn,
  disabled,
  onSelect,
}: AssistantPickerProps) {
  const [open, setOpen] = useState(false);
  // Per-user assistants (Part B): when the menu shows the full
  // starter list after filtering, `showAll` is true. It resets
  // every time the menu opens, so each open starts relevant-only.
  const [showAll, setShowAll] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;

    function handlePointerDown(event: PointerEvent) {
      if (
        event.target instanceof Node &&
        ref.current &&
        !ref.current.contains(event.target)
      ) {
        setOpen(false);
      }
    }

    function handleEscape(event: globalThis.KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }

    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleEscape);

    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleEscape);
    };
  }, [open ]);

  const currentName = (() => {
    if (value === "none") return "No assistant";
    if (value.startsWith("saved:")) {
      const found = savedAssistants.find(
        (assistant) => assistant.id === value.slice("saved:".length)
      );
      return found?.name ?? "Assistant";
    }
    if (value.startsWith("starter:")) {
      return value.slice("starter:".length);
    }
    return "No assistant";
  })();

  const CurrentIcon =
    value === "none"
      ? NO_ASSISTANT_ICON
      : assistantIconForName(currentName);

  const pick = (next: string) => {
    onSelect(next);
    setOpen(false);
  };

  // Fresh feed (P1, v5): starters + saved assistants ordered by the
  // same fresh-mix ranking as the home chips (top-scored + seeded
  // exploration, 24h-topic boost, rotation), computed fresh from
  // the live store each time the menu opens. `feedSeed` is fixed at
  // mount so the mix is stable while the menu is open and different
  // on the next open. Assistant picks are not recorded in P1 (the
  // store has no assistant-tap field) — ordering here comes from
  // chat-topic labels only.
  const [feedSeed] = useState(() => Date.now());
  const rankedStarters = useMemo(() => {
    const store = readSignalStore();
    return freshRank({
      items: STARTER_ASSISTANTS.map((starter) => ({
        ...starter,
        id: `starter:${starter.name}`,
        text: `${starter.name} ${starter.description}`,
      })),
      labels: mergeInferredLabels(
        readCachedInferredLabels(),
        topTopicLabels(store)
      ),
      taps: store.templateTaps,
      hotLabels: recentTopicLabels(store),
      lastShownIds: store.lastShownIds,
      lastShownAt: store.lastShownAt,
      seed: feedSeed,
    });
    // `open` is an invalidation trigger only: the memo reads the live
    // store, and the menu opening is what says "re-read it".
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    open,
    feedSeed,
  ]);
  // Generated assistants (0024): origin "generated" rows, proposed by
  // the once-a-day inference call from the user's own chats. They
  // are per-user by construction — the Part B starter filter must
  // NOT hide them — so they are split out of savedAssistants and
  // shown in their own "For you" section, always, above the
  // general catalogue. Rows without an origin are user-created
  // (pre-0024 rows have none).
  const { generated: generatedAssistants, user: userAssistants } =
    useMemo(() => splitSavedAssistants(savedAssistants), [savedAssistants]);

  const rankedSaved = useMemo(() => {
    const store = readSignalStore();
    return freshRank({
      items: userAssistants.map((assistant) => ({
        ...assistant,
        text: `${assistant.name} ${assistant.description}`,
      })),
      labels: mergeInferredLabels(
        readCachedInferredLabels(),
        topTopicLabels(store)
      ),
      taps: store.templateTaps,
      hotLabels: recentTopicLabels(store),
      lastShownIds: store.lastShownIds,
      lastShownAt: store.lastShownAt,
      seed: feedSeed,
    });
    // Same invalidation trigger as above.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    open,
    userAssistants,
    feedSeed,
  ]);

  // Generated assistants get the same fresh-feed ordering as the
  // rest of the picker, so a newly proposed assistant surfaces at
  // the top of the "For you" section.
  const rankedGenerated = useMemo(() => {
    const store = readSignalStore();
    return freshRank({
      items: generatedAssistants.map((assistant) => ({
        ...assistant,
        text: `${assistant.name} ${assistant.description}`,
      })),
      labels: mergeInferredLabels(
        readCachedInferredLabels(),
        topTopicLabels(store)
      ),
      taps: store.templateTaps,
      hotLabels: recentTopicLabels(store),
      lastShownIds: store.lastShownIds,
      lastShownAt: store.lastShownAt,
      seed: feedSeed,
    });
    // Same invalidation trigger as above.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    open,
    generatedAssistants,
    feedSeed,
  ]);

  // Per-user assistants (Part B): the labels that decide which
  // starters are relevant — the same inputs ranking already uses
  // (inferred labels + top local topic labels). Cold start (no
  // labels) = the full general set, unfiltered.
  const userLabels = useMemo(() => {
    const store = readSignalStore();
    return mergeInferredLabels(
      readCachedInferredLabels(),
      topTopicLabels(store)
    );
    // `open` is an invalidation trigger only: the memo reads the live
    // store, and the menu opening is what says "re-read it".
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Split the ranked starters by relevance for this user. The
  // selected starter is never hidden; saved assistants ("Your
  // assistants" above) are always shown in full and never pass
  // through this filter.
  const selectedStarterName = value.startsWith("starter:")
    ? value.slice("starter:".length)
    : null;
  const starterSplit = useMemo(
    () =>
      splitStartersByRelevance(
        rankedStarters,
        userLabels,
        selectedStarterName
      ),
    [rankedStarters, userLabels, selectedStarterName]
  );
  const visibleStarters = showAll ? rankedStarters : starterSplit.visible;
  // composer's Row 1 (relative) so it opens from the row's left edge
  // and stays inside the viewport on a phone.
  return (
    <div ref={ref} className="shrink-0">
      <button
        type="button"
        disabled={disabled}
        onClick={() => {
          if (!open) setShowAll(false);
          setOpen((current) => !current);
        }}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`Assistant: ${currentName}`}
        title={
          value === "none"
            ? "Chat with a custom assistant (optional)"
            : `Assistant: ${currentName} — its instructions shape every reply in this chat`
        }
        className="
          tap-target
          flex h-8 max-w-[170px] items-center gap-1.5
          rounded-full border border-white/[0.08] bg-white/[0.03]
          px-3 text-xs font-medium text-zinc-400
          transition-colors
          hover:bg-white/[0.06] hover:text-zinc-200
          disabled:cursor-not-allowed disabled:opacity-50
          focus-visible:outline-none
          focus-visible:ring-2
          focus-visible:ring-[#D4AF37]/60
        "
      >
        <AssistantIcon icon={CurrentIcon} size={14} />
        <span className="truncate">{currentName}</span>
        <ChevronDown
          className={`
            h-3.5 w-3.5 shrink-0 text-zinc-500
            transition-transform duration-150
            ${open ? "rotate-180" : ""}
          `}
          aria-hidden="true"
        />
      </button>

      {open && (
        <div
          className="
            absolute bottom-[43px] left-0 z-[9999]
            max-h-[min(380px,60vh)]
            w-[min(300px,calc(100vw-32px))]
            overflow-y-auto overflow-x-hidden
            rounded-xl border border-zinc-800
            bg-[#18181B] p-1.5
            shadow-[0_16px_45px_rgba(0,0,0,0.55)]
          "
          role="listbox"
          aria-label="Choose an assistant"
        >
          <button
            type="button"
            role="option"
            aria-selected={value === "none"}
            onClick={() => pick("none")}
            className="
              flex w-full items-center justify-between gap-3
              rounded-lg px-2.5 py-2 text-left
              text-sm font-medium transition-colors
              hover:bg-zinc-800/70
            "
          >
            <span className="flex min-w-0 flex-1 items-center gap-2.5">
              <AssistantAvatar name={null} size={32} />
              <span className="truncate text-zinc-200">No assistant</span>
            </span>
            {value === "none" && (
              <Check
                className="h-4 w-4 shrink-0 text-[#D4AF37]"
                aria-hidden="true"
              />
            )}
          </button>

          {signedIn && rankedGenerated.length > 0 && (
            <>
              <p className="px-2.5 pb-1 pt-2 text-[10px] font-medium uppercase tracking-[0.1em] text-zinc-500">
                For you
              </p>
              {rankedGenerated.map((assistant) => {
                const optionValue = `saved:${assistant.id}`;
                return (
                  <button
                    key={assistant.id}
                    type="button"
                    role="option"
                    aria-selected={value === optionValue}
                    onClick={() => pick(optionValue)}
                    className="
                      flex w-full items-center justify-between gap-3
                      rounded-lg px-2.5 py-2 text-left
                      text-sm font-medium transition-colors
                      hover:bg-zinc-800/70
                    "
                  >
                    <span className="flex min-w-0 flex-1 items-center gap-2.5">
                      <AssistantAvatar name={assistant.name} size={32} />
                      <span className="truncate text-zinc-200">
                        {assistant.name}
                      </span>
                      <span className="shrink-0 rounded-full border border-[#D4AF37]/40 px-1.5 py-0.5 text-[10px] font-medium text-[#D4AF37]">
                        Generated
                      </span>
                    </span>
                    {value === optionValue && (
                      <Check
                        className="h-4 w-4 shrink-0 text-[#D4AF37]"
                        aria-hidden="true"
                      />
                    )}
                  </button>
                );
              })}
            </>
          )}

          {signedIn && userAssistants.length > 0 && (
            <>
              <p className="px-2.5 pb-1 pt-2 text-[10px] font-medium uppercase tracking-[0.1em] text-zinc-500">
                Your assistants
              </p>
              {rankedSaved.map((assistant) => {
                const optionValue = `saved:${assistant.id}`;
                return (
                  <button
                    key={assistant.id}
                    type="button"
                    role="option"
                    aria-selected={value === optionValue}
                    onClick={() => pick(optionValue)}
                    className="
                      flex w-full items-center justify-between gap-3
                      rounded-lg px-2.5 py-2 text-left
                      text-sm font-medium transition-colors
                      hover:bg-zinc-800/70
                    "
                  >
                    <span className="flex min-w-0 flex-1 items-center gap-2.5">
                      <AssistantAvatar name={assistant.name} size={32} />
                      <span className="truncate text-zinc-200">
                        {assistant.name}
                      </span>
                    </span>
                    {value === optionValue && (
                      <Check
                        className="h-4 w-4 shrink-0 text-[#D4AF37]"
                        aria-hidden="true"
                      />
                    )}
                  </button>
                );
              })}
            </>
          )}

          <p className="px-2.5 pb-1 pt-2 text-[10px] font-medium uppercase tracking-[0.1em] text-zinc-500">
            Starters
          </p>
          {visibleStarters.map((starter) => {
            const optionValue = `starter:${starter.name}`;
            return (
              <button
                key={starter.name}
                type="button"
                role="option"
                aria-selected={value === optionValue}
                onClick={() => pick(optionValue)}
                className="
                  flex w-full items-center justify-between gap-3
                  rounded-lg px-2.5 py-2 text-left
                  text-sm font-medium transition-colors
                  hover:bg-zinc-800/70
                "
              >
                <span className="flex min-w-0 flex-1 items-center gap-2.5">
                  <AssistantAvatar name={starter.name} size={32} />
                  <span className="truncate text-zinc-200">
                    {starter.name}
                  </span>
                </span>
                {value === optionValue && (
                  <Check
                    className="h-4 w-4 shrink-0 text-[#D4AF37]"
                    aria-hidden="true"
                  />
                )}
              </button>
            );
          })}

          {starterSplit.filtered && (
            <button
              type="button"
              onClick={() => setShowAll((current) => !current)}
              className="
                flex w-full items-center gap-2
                rounded-lg px-2.5 py-2 text-left
                text-sm font-medium text-zinc-400
                transition-colors hover:bg-zinc-800/70 hover:text-zinc-200
              "
            >
              {showAll
                ? "Show relevant only"
                : `Show all assistants (${starterSplit.hiddenCount} more)`}
            </button>
          )}

          <div className="mt-1 border-t border-zinc-800/80 pt-1">
            <button
              type="button"
              onClick={() => pick("manage")}
              className="
                flex w-full items-center gap-2
                rounded-lg px-2.5 py-2 text-left
                text-sm font-medium text-[#D4AF37]
                transition-colors hover:bg-zinc-800/70
              "
            >
              Manage assistants…
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
