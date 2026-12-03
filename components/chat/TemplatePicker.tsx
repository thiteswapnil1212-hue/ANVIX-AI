"use client";

import { useCallback, useMemo, useState } from "react";
import {
  BookOpen,
  Bookmark,
  Brain,
  Bug,
  Calculator,
  CalendarDays,
  ClipboardCheck,
  Code,
  Contact,
  Feather,
  FileSearch,
  FileText,
  GraduationCap,
  Hammer,
  LayoutGrid,
  LayoutTemplate,
  Lightbulb,
  ListChecks,
  Mail,
  MailOpen,
  MessageCircleQuestion,
  MessagesSquare,
  Mic,
  NotebookPen,
  PenLine,
  Terminal,
  X,
  type LucideIcon,
} from "lucide-react";
import {
  PROMPT_TEMPLATE_CATEGORIES,
  type PromptTemplate,
  type PromptTemplateCategory,
  type PromptTemplateIcon,
} from "@/lib/prompt-templates";
import { freshRank } from "@/lib/personalisation";
import { mergeInferredLabels } from "@/lib/personalisation-inference";
import { readCachedInferredLabels } from "@/lib/personalisation-profile";
import {
  dismissedIdList,
  readSignalStore,
  recentTopicLabels,
  recordDismissed,
  recordTemplateTap,
  topTopicLabels,
} from "@/lib/personalisation-signals";

/**
 * Dismiss (P2): a dismissed template sinks to the bottom of its
 * list. The scorer penalty orders it below every non-dismissed
 * item in the base score — but freshRank's exploration interleave
 * can still lift a low-scored item into the middle of the output,
 * so the list is stably partitioned after ranking: non-dismissed
 * in fresh order first, dismissed in fresh order last.
 */
function orderDismissedLast<T extends { id: string }>(
  items: readonly T[],
  dismissedIds: ReadonlySet<string>
): T[] {
  return [
    ...items.filter((item) => !dismissedIds.has(item.id)),
    ...items.filter((item) => dismissedIds.has(item.id)),
  ];
}

export type TemplateCategoryFilter =
  | "all"
  | PromptTemplateCategory;

/**
 * Pictorial icons for the picker — one lucide line icon per icon key
 * from lib/prompt-templates. "bookmark" is the fallback for the
 * user's own saved templates, which carry no icon key.
 */
const TEMPLATE_ICONS: Record<PromptTemplateIcon, LucideIcon> = {
  "book-open": BookOpen,
  bookmark: Bookmark,
  brain: Brain,
  bug: Bug,
  calculator: Calculator,
  "calendar-days": CalendarDays,
  "clipboard-check": ClipboardCheck,
  code: Code,
  contact: Contact,
  feather: Feather,
  "file-search": FileSearch,
  "file-text": FileText,
  "graduation-cap": GraduationCap,
  hammer: Hammer,
  "layout-grid": LayoutGrid,
  "layout-template": LayoutTemplate,
  lightbulb: Lightbulb,
  "list-checks": ListChecks,
  mail: Mail,
  "mail-open": MailOpen,
  "message-circle-question": MessageCircleQuestion,
  "messages-square": MessagesSquare,
  mic: Mic,
  "notebook-pen": NotebookPen,
  "pen-line": PenLine,
  terminal: Terminal,
};

/** Small gold-tinted line icon for one icon key. */
function PickerIcon({
  iconKey,
  className,
}: {
  iconKey: PromptTemplateIcon;
  className?: string;
}) {
  const Icon = TEMPLATE_ICONS[iconKey];
  return <Icon className={className} aria-hidden="true" />;
}

/**
 * Prompt template picker popup (P2 split) — search + category chips
 * + the 18 templates + the {{…}} hint. Render-only extraction from
 * ChatInput; open state and outside-click handling stay in the
 * parent. No behaviour changed.
 */

interface TemplatePickerProps {
  query: string;
  onQueryChange: (value: string) => void;
  category: TemplateCategoryFilter;
  onCategoryChange: (category: TemplateCategoryFilter) => void;
  visibleTemplates: PromptTemplate[];
  onApply: (prompt: string) => void;
  /**
   * The user's own saved templates (Wave 2). Shown in a "My
   * templates" section above the static list, outside the category
   * filter (their stored category is 'study' and inert in v1) —
   * the query filter still applies (ChatInput filters them).
   */
  userTemplates?: PromptTemplate[];
  /** Delete one of the user's own templates (the × per mine row). */
  onDeleteUserTemplate?: (id: string) => void;
}

export default function TemplatePicker({
  query,
  onQueryChange,
  category,
  onCategoryChange,
  visibleTemplates,
  onApply,
  userTemplates = [],
  onDeleteUserTemplate,
}: TemplatePickerProps) {
  // Fresh feed (P1, v5): the same fresh-mix ranking as the home
  // chips, computed fresh from the live store each time the list
  // changes — top-scored + seeded exploration, 24h-topic boost,
  // rotation. `feedSeed` is fixed at mount (one picker open = one
  // seed) so typing a search does not reshuffle the list.
  // `signalVersion` bumps on a dismiss so both lists re-rank from
  // the fresh store (P2).
  const [feedSeed] = useState(() => Date.now());
  const [signalVersion, setSignalVersion] = useState(0);
  const rankedTemplates = useMemo(() => {
    const store = readSignalStore();
    const dismissedIds = dismissedIdList(store);
    return orderDismissedLast(
      freshRank({
        items: visibleTemplates.map((template) => ({
          ...template,
          text: `${template.title} ${template.description}`,
        })),
        labels: mergeInferredLabels(
          readCachedInferredLabels(),
          topTopicLabels(store)
        ),
        taps: store.templateTaps,
        hotLabels: recentTopicLabels(store),
        dismissedIds,
        lastShownIds: store.lastShownIds,
        lastShownAt: store.lastShownAt,
        seed: feedSeed,
      }),
      new Set(dismissedIds)
    );
    // `signalVersion` is an invalidation trigger only: the memo reads
    // the live store, and the bump is what says "re-read it".
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visibleTemplates, feedSeed, signalVersion]);
  const rankedUserTemplates = useMemo(() => {
    const store = readSignalStore();
    const dismissedIds = dismissedIdList(store);
    return orderDismissedLast(
      freshRank({
        items: userTemplates.map((template) => ({
          ...template,
          text: `${template.title} ${template.description}`,
        })),
        labels: mergeInferredLabels(
          readCachedInferredLabels(),
          topTopicLabels(store)
        ),
        taps: store.templateTaps,
        hotLabels: recentTopicLabels(store),
        dismissedIds,
        lastShownIds: store.lastShownIds,
        lastShownAt: store.lastShownAt,
        seed: feedSeed,
      }),
      new Set(dismissedIds)
    );
    // `signalVersion` is an invalidation trigger only: the memo reads
    // the live store, and the bump is what says "re-read it".
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userTemplates, feedSeed, signalVersion]);

  // Dismiss (P2): "not interested" on a template row — recorded,
  // then both lists re-rank so the row sinks to the bottom of its
  // list. The × is its own button, so dismissing never applies
  // the template.
  const handleDismiss = useCallback((templateId: string) => {
    recordDismissed(templateId);
    setSignalVersion((version) => version + 1);
  }, []);
  return (
    <div
      className="
        absolute bottom-[43px] left-0 z-[9999]
        max-h-[min(420px,60vh)]
        w-[min(340px,calc(100vw-32px))]
        overflow-y-auto overflow-x-hidden
        rounded-xl border border-zinc-800
        bg-[#18181B] p-1.5
        shadow-[0_16px_45px_rgba(0,0,0,0.55)]
      "
      aria-label="Prompt templates"
    >
      <div className="px-2.5 pb-2 pt-2">
        <p className="text-[10px] font-medium uppercase tracking-[0.1em] text-zinc-500">
          Start from a template
        </p>
        <input
          type="search"
          value={query}
          onChange={(event) => onQueryChange(event.target.value)}
          placeholder="Search templates…"
          aria-label="Search prompt templates"
          className="
            mt-2 w-full rounded-lg border
            border-zinc-800 bg-[#151518]
            px-2.5 py-2 text-xs text-zinc-200
            outline-none placeholder:text-zinc-500
            focus:border-[#D4AF37]/40
          "
        />
        <div
          className="mt-2 flex flex-wrap gap-1"
          role="group"
          aria-label="Template category"
        >
          <button
            type="button"
            onClick={() => onCategoryChange("all")}
            aria-pressed={category === "all"}
            className={`
              inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1
              text-[11px] font-medium transition-colors
              ${
                category === "all"
                  ? "border-[#D4AF37]/50 bg-[#D4AF37]/10 text-[#E9C96B]"
                  : "border-zinc-800 text-zinc-400 hover:bg-zinc-800/70 hover:text-zinc-200"
              }
            `}
          >
            <PickerIcon iconKey="layout-grid" className="h-3 w-3 shrink-0" />
            All
          </button>
          {PROMPT_TEMPLATE_CATEGORIES.map((templateCategory) => (
              <button
                key={templateCategory.id}
                type="button"
                onClick={() => onCategoryChange(templateCategory.id)}
                aria-pressed={category === templateCategory.id}
                title={templateCategory.hint}
                className={`
                  inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1
                  text-[11px] font-medium transition-colors
                  ${
                    category === templateCategory.id
                      ? "border-[#D4AF37]/50 bg-[#D4AF37]/10 text-[#E9C96B]"
                      : "border-zinc-800 text-zinc-400 hover:bg-zinc-800/70 hover:text-zinc-200"
                  }
                `}
              >
                <PickerIcon
                  iconKey={templateCategory.icon}
                  className="h-3 w-3 shrink-0"
                />
                {templateCategory.label}
              </button>
            )
          )}
        </div>
      </div>

      <div className="space-y-0.5" role="listbox" aria-label="Templates">
        {/* My templates (Wave 2): the user's own saved prompts, in
            their own section above the static list. Each row has a ×
            to delete it (v1's only manage spot — there is no
            edit/rename UI). */}
        {rankedUserTemplates.length > 0 && (
          <>
            <p className="px-2.5 pb-1 pt-1 text-[10px] font-medium uppercase tracking-[0.1em] text-[#D4AF37]/80">
              My templates
            </p>
            {rankedUserTemplates.map((template) => (
              <div
                key={template.id}
                role="option"
                aria-selected={false}
                className="flex w-full items-start gap-1 rounded-lg transition-colors hover:bg-zinc-800/70"
              >
                <button
                  type="button"
                  onClick={() => {
                    // Personalisation (P1): observe the tap.
                    recordTemplateTap(template.id);
                    onApply(template.prompt);
                  }}
                  className="flex min-w-0 flex-1 items-start gap-2.5 rounded-lg px-2.5 py-2.5 text-left"
                >
                  <PickerIcon
                    iconKey={template.icon ?? "bookmark"}
                    className="mt-0.5 h-4 w-4 shrink-0 text-[#D4AF37]/80"
                  />
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="truncate text-sm font-medium text-zinc-100">
                      {template.title}
                    </span>
                    <span className="text-[11px] leading-4 text-zinc-500">
                      {template.description}
                    </span>
                  </span>
                </button>
                {/* Dismiss (P2): its own ×, gold on hover — next to
                    the delete × (zinc on hover), which removes the
                    template entirely. Dismissing only sinks the row
                    to the bottom of this list. */}
                <button
                  type="button"
                  onClick={() => handleDismiss(template.id)}
                  aria-label={`Not interested in ${template.title}`}
                  title="Not interested"
                  className="
                      mt-2 mr-1 inline-flex h-7 w-7 shrink-0 items-center
                      justify-center rounded-md text-zinc-500 transition
                      hover:bg-white/[0.06] hover:text-[#E9C96B]
                      focus-visible:outline-none focus-visible:ring-2
                      focus-visible:ring-[#D4AF37]/60
                    "
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
                {onDeleteUserTemplate && (
                  <button
                    type="button"
                    onClick={() => onDeleteUserTemplate(template.id)}
                    aria-label={`Delete template ${template.title}`}
                    title="Delete this template"
                    className="
                      mt-2 mr-1 inline-flex h-7 w-7 shrink-0 items-center
                      justify-center rounded-md text-zinc-500 transition
                      hover:bg-white/[0.06] hover:text-zinc-200
                      focus-visible:outline-none focus-visible:ring-2
                      focus-visible:ring-[#D4AF37]/60
                    "
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                )}
              </div>
            ))}
          </>
        )}

        {rankedTemplates.map((template) => (
          <div
            key={template.id}
            role="option"
            aria-selected={false}
            className="flex w-full items-start gap-1 rounded-lg transition-colors hover:bg-zinc-800/70"
          >
            <button
              type="button"
              onClick={() => {
                // Personalisation (P1): observe the tap.
                recordTemplateTap(template.id);
                onApply(template.prompt);
              }}
              className="
              flex min-w-0 flex-1 items-start gap-2.5
              rounded-lg px-2.5 py-2.5
              text-left
            "
            >
              <PickerIcon
                iconKey={template.icon ?? "bookmark"}
                className="mt-0.5 h-4 w-4 shrink-0 text-[#D4AF37]/80"
              />
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="text-sm font-medium text-zinc-100">
                  {template.title}
                </span>
                <span className="text-[11px] leading-4 text-zinc-500">
                  {template.description}
                </span>
              </span>
            </button>
            {/* Dismiss (P2): its own × — never applies the template. */}
            <button
              type="button"
              onClick={() => handleDismiss(template.id)}
              aria-label={`Not interested in ${template.title}`}
              title="Not interested"
              className="
                      mt-2 mr-1 inline-flex h-7 w-7 shrink-0 items-center
                      justify-center rounded-md text-zinc-500 transition
                      hover:bg-white/[0.06] hover:text-[#E9C96B]
                      focus-visible:outline-none focus-visible:ring-2
                      focus-visible:ring-[#D4AF37]/60
                    "
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        ))}

        {visibleTemplates.length === 0 && userTemplates.length === 0 && (
          <p className="px-2.5 py-4 text-center text-xs text-zinc-500">
            No templates match that search.
          </p>
        )}
      </div>

      <p className="border-t border-zinc-800/80 px-2.5 pb-1 pt-2.5 text-[11px] leading-5 text-zinc-500">
        Tap a template to fill the composer — replace the{" "}
        <span className="font-mono text-zinc-400">{"{{…}}"}</span>{" "}
        parts with your details before sending.
      </p>
    </div>
  );
}
