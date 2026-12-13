import type { InputHTMLAttributes, Ref } from "react";
import { cn } from "@/lib/utils";

/**
 * H-19: the ONE text-like input. The pattern
 * `h-10 w-full rounded-lg border border-line bg-chat-canvas px-3
 * text-sm … focus:border-gold/40` was copied ~34× (one copy had
 * already drifted). All props (id, aria-*, handlers, type) pass
 * through untouched; `className` carries layout only (flex-1,
 * min-w-0, pl-10 for icon inputs…). Textareas/selects keep their
 * own markup — they are not this pattern.
 */
export function TextInput({
  className,
  ref,
  ...props
}: InputHTMLAttributes<HTMLInputElement> & {
  ref?: Ref<HTMLInputElement>;
}) {
  return (
    <input
      ref={ref}
      className={cn(
        "h-10 w-full min-w-0 rounded-input border border-line bg-chat-canvas px-3 text-sm text-zinc-100 outline-none transition placeholder:text-zinc-400 focus:border-gold/40 focus-visible:ring-2 focus-visible:ring-gold/70 disabled:cursor-not-allowed disabled:opacity-50",
        className
      )}
      {...props}
    />
  );
}
