import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * H-07/H-08/H-20: the ONE section-card system. PanelCard was dead
 * code (0 usages) while dashboard/settings/assistants/pricing each
 * re-implemented the same shell; it is now adopted as that shell
 * with the standard card recipe (border-line, bg-surface,
 * rounded-card, shadow-card). One card level per section: rows
 * inside a PanelCard stay flat (dividers / hover fill, no nested
 * bordered cards); icon tiles are the only inner boxes.
 *
 * `title`/`description`/`icon`/`action` render the standard header
 * when provided; omit them for a bare shell whose heading lives
 * outside (settings sections) or is custom.
 */
interface PanelCardProps {
  title?: string;
  description?: string;
  icon?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
  /** Element to render; `aside` for dashboard side panels. */
  as?: "section" | "aside" | "div" | "article";
  id?: string;
}

export default function PanelCard({
  title,
  description,
  icon,
  action,
  children,
  className,
  as: Tag = "section",
  id,
}: PanelCardProps) {
  return (
    <Tag
      id={id}
      className={cn(
        "relative overflow-hidden rounded-card border border-line bg-surface p-5 shadow-card sm:p-6",
        className
      )}
    >
      {title ? (
        <div className="mb-5 flex items-start justify-between gap-4 sm:mb-6">
          <div className="min-w-0">
            <div className="flex items-center gap-3">
              {icon ? (
                <span
                  aria-hidden="true"
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-line bg-chat-canvas text-gold [&_svg]:h-5 [&_svg]:w-5"
                >
                  {icon}
                </span>
              ) : null}
              <h2 className="text-xl font-semibold tracking-tight text-white">
                {title}
              </h2>
            </div>
            {description ? (
              <p className="mt-2 max-w-xl text-sm leading-6 text-zinc-400">
                {description}
              </p>
            ) : null}
          </div>
          {action ? <div className="shrink-0">{action}</div> : null}
        </div>
      ) : null}
      <div className="relative min-w-0">{children}</div>
    </Tag>
  );
}
