"use client";

import {
  PROMPT_TEMPLATE_CATEGORIES,
  type PromptTemplate,
  type PromptTemplateCategory,
} from "@/lib/prompt-templates";

export type TemplateCategoryFilter =
  | "all"
  | PromptTemplateCategory;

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
}

export default function TemplatePicker({
  query,
  onQueryChange,
  category,
  onCategoryChange,
  visibleTemplates,
  onApply,
}: TemplatePickerProps) {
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
              rounded-full border px-2.5 py-1
              text-[11px] font-medium transition-colors
              ${
                category === "all"
                  ? "border-[#D4AF37]/50 bg-[#D4AF37]/10 text-[#E9C96B]"
                  : "border-zinc-800 text-zinc-400 hover:bg-zinc-800/70 hover:text-zinc-200"
              }
            `}
          >
            All
          </button>
          {PROMPT_TEMPLATE_CATEGORIES.map(
            (templateCategory: PromptTemplateCategory) => (
              <button
                key={templateCategory.id}
                type="button"
                onClick={() => onCategoryChange(templateCategory.id)}
                aria-pressed={category === templateCategory.id}
                title={templateCategory.hint}
                className={`
                  rounded-full border px-2.5 py-1
                  text-[11px] font-medium transition-colors
                  ${
                    category === templateCategory.id
                      ? "border-[#D4AF37]/50 bg-[#D4AF37]/10 text-[#E9C96B]"
                      : "border-zinc-800 text-zinc-400 hover:bg-zinc-800/70 hover:text-zinc-200"
                  }
                `}
              >
                {templateCategory.label}
              </button>
            )
          )}
        </div>
      </div>

      <div className="space-y-0.5" role="listbox" aria-label="Templates">
        {visibleTemplates.map((template) => (
          <button
            key={template.id}
            type="button"
            role="option"
            aria-selected={false}
            onClick={() => onApply(template.prompt)}
            className="
              flex w-full flex-col gap-0.5
              rounded-lg px-2.5 py-2.5
              text-left transition-colors
              hover:bg-zinc-800/70
            "
          >
            <span className="text-sm font-medium text-zinc-100">
              {template.title}
            </span>
            <span className="text-[11px] leading-4 text-zinc-500">
              {template.description}
            </span>
          </button>
        ))}

        {visibleTemplates.length === 0 && (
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
