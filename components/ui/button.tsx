
import { Button as ButtonPrimitive } from "@base-ui/react/button";
import {
  cva,
  type VariantProps,
} from "class-variance-authority";
import { Loader2 } from "lucide-react";

import { cn } from "@/lib/utils";

const buttonVariants = cva(
  [
    "group/button relative inline-flex shrink-0 items-center justify-center",
    "rounded-xl border border-transparent bg-clip-padding",
    "text-sm font-medium whitespace-nowrap",
    "transition-colors duration-200 ease-out",
    "outline-none select-none",
    "focus-visible:ring-2 focus-visible:ring-gold/70",
    "focus-visible:ring-offset-2 focus-visible:ring-offset-background",
    "active:translate-y-px",
    "disabled:cursor-not-allowed disabled:opacity-50",
    "aria-invalid:border-destructive",
    "motion-reduce:transition-none motion-reduce:transform-none",
    "[&_svg]:pointer-events-none [&_svg]:shrink-0",
    "[&_svg:not([class*='size-'])]:size-4",
  ].join(" "),
  {
    variants: {
      variant: {
        default:
          "border-gold/20 bg-gold text-black shadow-sm shadow-gold/10 hover:border-gold-hover hover:bg-gold-hover hover:shadow-md hover:shadow-gold/10",

        outline:
          "border-border bg-background text-foreground hover:border-gold/40 hover:bg-gold/5",

        secondary:
          "border-zinc-800 bg-zinc-900 text-zinc-100 hover:border-zinc-700 hover:bg-zinc-800",

        ghost:
          "text-muted-foreground hover:bg-muted hover:text-foreground",

        destructive:
          "border-destructive/20 bg-destructive/10 text-destructive hover:bg-destructive/20",

        link:
          "h-auto min-h-11 rounded-none p-0 text-primary underline underline-offset-4 hover:underline",
      },

      size: {
        default: "h-11 min-w-11 gap-2 px-3.5",
        xs: "h-11 min-w-11 gap-1 rounded-md px-2 text-xs",
        sm: "h-11 min-w-11 gap-1.5 rounded-lg px-3 text-xs",
        lg: "h-11 gap-2.5 rounded-xl px-5 text-sm",
        icon: "size-11",
        "icon-xs": "size-11 rounded-md",
        "icon-sm": "size-11 rounded-lg",
        "icon-lg": "size-11 rounded-xl",
      },
    },

    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
);

type ButtonProps =
  ButtonPrimitive.Props &
  VariantProps<typeof buttonVariants> & {
    loading?: boolean;
    loadingText?: string;
  };

function Button({
  className,
  variant = "default",
  size = "default",
  loading = false,
  loadingText,
  disabled,
  children,
  ...props
}: ButtonProps) {
  const isDisabled = Boolean(disabled || loading);

  return (
    <ButtonPrimitive
      data-slot="button"
      className={cn(
        buttonVariants({
          variant,
          size,
          className,
        })
      )}
      disabled={isDisabled}
      aria-busy={loading || undefined}
      {...props}
    >
      {loading ? (
        <>
          <Loader2
            className="size-4 motion-safe:animate-spin"
            aria-hidden="true"
          />

          <span>
            {loadingText ?? children}
          </span>
        </>
      ) : (
        children
      )}

      {loading && (
        <span
          className="sr-only"
          role="status"
          aria-live="polite"
        >
          {loadingText ?? "Loading"}
        </span>
      )}
    </ButtonPrimitive>
  );
}

export { Button, buttonVariants };