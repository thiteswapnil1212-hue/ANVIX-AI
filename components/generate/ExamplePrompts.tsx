
"use client";

import { memo, useCallback } from "react";
import {
  ArrowRight,
  Cake,
  GraduationCap,
  Sparkles,
  Store,
  WandSparkles,
} from "lucide-react";
import { Button } from "@/components/ui/button";

interface ExamplePrompt {
  id: string;
  title: string;
  description: string;
  prompt: string;
  icon: typeof WandSparkles;
  tag: string;
  accent: string;
}

interface ExamplePromptsProps {
  onSelect: (prompt: string) => void;
  disabled?: boolean;
}

const examples: ExamplePrompt[] = [
  {
    id: "shop-page",
    title: "A page for my shop",
    description:
      "Show what you sell, your prices, opening hours, and how to reach you — easy to read on a phone.",
    prompt:
      "Make a simple, friendly page for my small shop. Include what we sell with prices, our opening hours, our address, and a clear button to message us on WhatsApp. Use warm colours, big readable text, and a layout that works well on phones.",
    icon: Store,
    tag: "Everyday",
    accent: "from-gold/10",
  },
  {
    id: "birthday-planner",
    title: "Birthday party planner",
    description:
      "Keep the guest list, food, decorations, and budget for a party in one cheerful place.",
    prompt:
      "Make a cheerful birthday party planner where I can keep a guest list and tick off who has confirmed, list the food and decorations I need to buy, note the date and place, and see how much of my budget I have spent so far.",
    icon: Cake,
    tag: "Fun",
    accent: "from-gold/10",
  },
  {
    id: "study-quiz",
    title: "Study quiz",
    description:
      "Practise questions one at a time, see if you were right, and get your score at the end.",
    prompt:
      "Make a friendly study quiz app where I can pick a topic, answer one question at a time, see right away whether I was correct with a short explanation, and get my score at the end with a button to try again.",
    icon: GraduationCap,
    tag: "Learning",
    accent: "from-gold/10",
  },
];

function ExamplePrompts({
  onSelect,
  disabled = false,
}: ExamplePromptsProps) {
  const handleSelect = useCallback(
    (prompt: string) => {
      if (disabled) return;
      onSelect(prompt);
    },
    [disabled, onSelect]
  );

  return (
    <section
      aria-labelledby="example-prompts-title"
      className="relative w-full"
    >
      {/* Section heading */}
      <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <div className="mb-2 flex items-center gap-2">
            <span className="flex h-6 w-6 items-center justify-center rounded-lg border border-gold/20 bg-gold/10">
              <Sparkles
                className="h-4 w-4 text-gold"
                strokeWidth={1.8}
                aria-hidden="true"
              />
            </span>

            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-gold">
              Quick start
            </p>
          </div>

          <h2
            id="example-prompts-title"
            className="text-xl font-semibold tracking-tight text-white sm:text-2xl"
          >
            What would you like to make?
          </h2>

          <p className="mt-1.5 max-w-xl text-xs leading-5 text-zinc-400 sm:text-sm">
            Start with an idea below, change the words, and make it yours.
          </p>
        </div>

        <div className="inline-flex w-fit items-center gap-2 rounded-full border border-line-soft bg-fill-soft px-3 py-1.5">
          <span className="text-xs text-zinc-400">
            {examples.length} starter ideas
          </span>
        </div>
      </div>

      {/* Starter idea cards */}
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
        {examples.map((example, index) => {
          const Icon = example.icon;

          return (
            <Button variant="outline"
              key={example.id}
              type="button"
              disabled={disabled}
              onClick={() => handleSelect(example.prompt)}
              aria-label={`Use ${example.title} prompt`}
              className="group/card relative h-auto min-w-0 flex-col items-stretch whitespace-normal rounded-card border-line bg-surface p-5 text-left shadow-card hover:border-line-strong hover:bg-surface"
            >
              {/* Gold glow */}
              <div
                aria-hidden="true"
                className={`
                  pointer-events-none absolute -right-16 -top-20
                  h-44 w-44 rounded-full
                  bg-gradient-to-br ${example.accent}
                  to-transparent blur-3xl
                  opacity-40 transition-opacity duration-300
                  group-hover/card:opacity-100
                `}
              />

              {/* Top row */}
              <div className="relative flex w-full items-center justify-between">
                <div className="
                  flex h-11 w-11 items-center justify-center
                  rounded-xl border border-gold/20
                  bg-gold/10
                  transition-all duration-200
                  group-hover/card:border-gold/20
                  group-hover/card:bg-gold/[0.10]
                ">
                  <Icon
                    className="h-5 w-5 text-gold transition-transform duration-200 group-hover/card:scale-110"
                    strokeWidth={1.8}
                    aria-hidden="true"
                  />
                </div>

                <span className="
                  flex h-8 w-8 items-center justify-center
                  rounded-full border border-line
                  bg-chat-canvas text-zinc-400
                  transition-all duration-200
                  group-hover/card:border-gold/20
                  group-hover/card:text-gold
                ">
                  <ArrowRight className="h-4 w-4 transition-transform duration-200 group-hover/card:translate-x-0.5" strokeWidth={1.8} />
                </span>
              </div>

              {/* Category */}
              <div className="relative mt-5">
                <span className="
                  inline-flex items-center rounded-full
                  border border-line-soft
                  bg-fill-soft px-2.5 py-1
                  text-xs font-semibold uppercase
                  tracking-[0.10em] text-zinc-400
                  transition-colors
                  group-hover/card:border-gold/20
                  group-hover/card:text-gold
                ">
                  {example.tag}
                </span>
              </div>

              {/* Copy */}
              <div className="relative mt-3 flex-1">
                <h3 className="text-sm font-semibold text-zinc-100 transition-colors group-hover/card:text-white sm:text-base">
                  {example.title}
                </h3>

                <p className="mt-2 min-h-[60px] text-xs leading-5 text-zinc-400 sm:text-sm">
                  {example.description}
                </p>
              </div>

              {/* Footer */}
              <div className="
                relative mt-5 flex items-center
                justify-between border-t border-line-soft
                pt-3
              ">
                <span className="text-xs font-medium text-zinc-400 transition-colors group-hover/card:text-gold">
                  Use this idea
                </span>

                <span className="flex items-center gap-1 text-xs text-zinc-400">
                  <Sparkles className="h-4 w-4" strokeWidth={1.8} />
                  Prompt {index + 1}
                </span>
              </div>
            </Button>
          );
        })}
      </div>

      {disabled && (
        <p className="mt-3 text-xs text-zinc-400" role="status">
          Prompt selection is temporarily unavailable.
        </p>
      )}
    </section>
  );
}

export default memo(ExamplePrompts);