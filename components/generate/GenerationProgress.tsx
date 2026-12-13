"use client";

import {
  Check,
  Loader2,
  Sparkles,
} from "lucide-react";

interface GenerateProgressProps {
  currentStep?: number;
  completed?: boolean;
}

const steps = [
  {
    title: "Understanding your idea",
    description: "Analyzing your product requirements",
  },
  {
    title: "Planning architecture",
    description: "Preparing the application structure",
  },
  {
    title: "Building workspace",
    description: "Generating your initial workspace",
  },
  {
    title: "Finalizing experience",
    description: "Preparing your workspace for review",
  },
] as const;

const TOTAL_STEPS = steps.length;

function clampStep(value: number): number {
  if (!Number.isFinite(value)) {
    return 1;
  }

  return Math.min(
    Math.max(Math.floor(value), 0),
    TOTAL_STEPS
  );
}

export default function GenerateProgress({
  currentStep = 1,
  completed = false,
}: GenerateProgressProps) {
  const safeStep = clampStep(currentStep);

  const progress = completed
    ? 100
    : Math.round((safeStep / TOTAL_STEPS) * 100);

  const currentStepData =
    safeStep > 0
      ? steps[safeStep - 1]
      : undefined;

  const activeStep = completed
    ? "All steps completed"
    : currentStepData?.title ?? "Preparing to start";

  const statusLabel = completed
    ? "Complete"
    : safeStep === 0
      ? "Preparing"
      : `Step ${safeStep} of ${TOTAL_STEPS}`;

  return (
    <section
      aria-labelledby="generation-progress-title"
      className="
        relative
        isolate
        overflow-hidden
        rounded-card
        border
        border-gold/20
        bg-surface
        shadow-popover
      "
    >
      {/* Ambient glow */}
      <div
        aria-hidden="true"
        className="
          pointer-events-none
          absolute
          -right-32
          -top-32
          -z-10
          h-64
          w-64
          rounded-full
          bg-gold/10
          blur-[90px]
        "
      />

      {/* Top highlight */}
      <div
        aria-hidden="true"
        className="
          pointer-events-none
          absolute
          inset-x-0
          top-0
          h-px
          bg-gradient-to-r
          from-transparent
          via-gold/40
          to-transparent
        "
      />

      <div className="relative p-5 sm:p-6 lg:p-7">
        {/* Header */}
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex min-w-0 items-start gap-4">
            <div
              aria-hidden="true"
              className={`
                flex
                h-11
                w-11
                shrink-0
                items-center
                justify-center
                rounded-xl
                border
                shadow-card
                ${
                  completed
                    ? "border-emerald-500/20 bg-emerald-500/[0.07]"
                    : "border-gold/20 bg-gold/10"
                }
              `}
            >
              {completed ? (
                <Check
                  className="h-5 w-5 text-emerald-400"
                  strokeWidth={1.8}
                />
              ) : (
                <Sparkles
                  className="h-5 w-5 text-gold"
                  strokeWidth={1.8}
                />
              )}
            </div>

            <div className="min-w-0">
              <h2
                id="generation-progress-title"
                className="text-sm font-semibold text-white sm:text-base"
              >
                {completed
                  ? "Your workspace is ready"
                  : "ANVIX is building your workspace"}
              </h2>

              <p className="mt-1 text-xs leading-5 text-zinc-400">
                {completed
                  ? "Your workspace is ready for you to review."
                  : "Your idea is being turned into a structured workspace."}
              </p>
            </div>
          </div>

          {/* Percentage */}
          <div
            className={`
              flex
              shrink-0
              items-center
              gap-2
              self-start
              rounded-full
              border
              px-3
              py-1.5
              sm:self-center
              ${
                completed
                  ? "border-emerald-500/20 bg-emerald-500/[0.06]"
                  : "border-gold/20 bg-gold/10"
              }
            `}
          >
            {completed ? (
              <Check
                className="h-4 w-4 text-emerald-400"
                aria-hidden="true"
              />
            ) : (
              <span
                aria-hidden="true"
                className="
                  h-1.5
                  w-1.5
                  rounded-full
                  bg-gold
                  motion-safe:animate-pulse
                "
              />
            )}

            <span
              className={`
                text-xs
                font-semibold
                tabular-nums
                ${
                  completed
                    ? "text-emerald-400"
                    : "text-gold"
                }
              `}
            >
              {progress}%
            </span>
          </div>
        </div>

        {/* Progress */}
        <div className="mt-6">
          <div
            role="progressbar"
            aria-label="Workspace generation progress"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={progress}
            aria-valuetext={`${progress}% complete`}
            className="
              h-1.5
              overflow-hidden
              rounded-full
              bg-fill-strong
            "
          >
            <div
              className="
                h-full
                rounded-full
                bg-gradient-to-r
                from-gold
                via-gold
                to-gold-hover
                transition-[width]
                duration-500
                ease-out
                motion-reduce:transition-none
              "
              style={{
                width: `${progress}%`,
              }}
            />
          </div>

          <div className="mt-2 flex items-center justify-between gap-3">
            <span className="min-w-0 truncate text-xs text-zinc-400">
              {activeStep}
            </span>

            <span className="shrink-0 text-xs tabular-nums text-zinc-400">
              {statusLabel}
            </span>
          </div>
        </div>

        {/* Steps */}
        <ol
          className="mt-6 grid gap-2.5 lg:grid-cols-2"
          aria-label="Workspace generation steps"
        >
          {steps.map((step, index) => {
            const stepNumber = index + 1;

            const isComplete =
              completed || stepNumber < safeStep;

            const isCurrent =
              !completed &&
              safeStep > 0 &&
              stepNumber === safeStep;

            return (
              <li
                key={step.title}
                aria-current={
                  isCurrent ? "step" : undefined
                }
                className={`
                  relative
                  flex
                  min-w-0
                  items-center
                  gap-3
                  rounded-xl
                  border
                  px-3.5
                  py-3.5
                  transition-colors
                  duration-200
                  motion-reduce:transition-none
                  ${
                    isComplete
                      ? "border-emerald-500/15 bg-emerald-500/[0.035]"
                      : isCurrent
                        ? "border-gold/20 bg-gold/10"
                        : "border-line bg-chat-canvas/70"
                  }
                `}
              >
                {/* Step indicator */}
                <div
                  aria-hidden="true"
                  className={`
                    flex
                    h-9
                    w-9
                    shrink-0
                    items-center
                    justify-center
                    rounded-xl
                    border
                    ${
                      isComplete
                        ? "border-emerald-500/20 bg-emerald-500/[0.08]"
                        : isCurrent
                          ? "border-gold/20 bg-gold/10"
                          : "border-line-soft bg-surface-3/70"
                    }
                  `}
                >
                  {isComplete ? (
                    <Check
                      className="h-4 w-4 text-emerald-400"
                      strokeWidth={1.8}
                    />
                  ) : isCurrent ? (
                    <Loader2
                      className="
                        h-4
                        w-4
                        text-gold
                        motion-safe:animate-spin
                      "
                      strokeWidth={1.8}
                    />
                  ) : (
                    <span className="text-xs font-semibold tabular-nums text-zinc-400">
                      {stepNumber}
                    </span>
                  )}
                </div>

                {/* Step content */}
                <div className="min-w-0 flex-1">
                  <div className="flex min-w-0 items-center justify-between gap-2">
                    <p
                      className={`
                        truncate
                        text-xs
                        font-medium
                        ${
                          isComplete
                            ? "text-zinc-300"
                            : isCurrent
                              ? "text-white"
                              : "text-zinc-400"
                        }
                      `}
                    >
                      {step.title}
                    </p>

                    <span
                      className={`
                        shrink-0
                        text-xs
                        font-medium
                        ${
                          isComplete
                            ? "text-emerald-400/80"
                            : isCurrent
                              ? "text-gold"
                              : "text-zinc-400"
                        }
                      `}
                    >
                      {isComplete
                        ? "Done"
                        : isCurrent
                          ? "Working"
                          : "Queued"}
                    </span>
                  </div>

                  <p
                    className={`
                      mt-1
                      truncate
                      text-xs
                      ${
                        isCurrent
                          ? "text-zinc-400"
                          : "text-zinc-400"
                      }
                    `}
                  >
                    {step.description}
                  </p>
                </div>
              </li>
            );
          })}
        </ol>

        {/* Footer */}
        <div
          className="
            mt-5
            flex
            items-start
            gap-2.5
            rounded-xl
            border
            border-line-soft
            bg-black/20
            px-3.5
            py-3
          "
        >
          {completed ? (
            <Check
              aria-hidden="true"
              className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400/80"
              strokeWidth={1.8}
            />
          ) : (
            <Sparkles
              aria-hidden="true"
              className="mt-0.5 h-4 w-4 shrink-0 text-gold/70"
            />
          )}

          <p className="text-xs leading-5 text-zinc-400">
            {completed
              ? "Generation is complete. You can now review and refine your workspace."
              : safeStep === 0
                ? "ANVIX is preparing the generation pipeline."
                : "Progress reflects the current stage reported by the generation flow."}
          </p>
        </div>

        {/* Screen-reader announcement */}
        <p
          className="sr-only"
          role="status"
          aria-live="polite"
        >
          {completed
            ? "Workspace generation complete."
            : safeStep === 0
              ? "Workspace generation is preparing to start."
              : `Step ${safeStep} of ${TOTAL_STEPS}: ${activeStep}.`}
        </p>
      </div>
    </section>
  );
}