import { cn } from "@/lib/utils";

/**
 * H-10: the ONE skeleton kit. The five loading.tsx shells were
 * near-identical copies of animate-pulse bars (and the dashboard
 * one showed 3 cards that don't match the real 2-panel layout).
 * Every loading shell now composes these primitives to mirror its
 * real layout. Server-safe: no client imports.
 */
export function Skeleton({ className }: { className?: string }) {
  return (
    <div
      aria-hidden="true"
      className={cn("animate-pulse rounded-input bg-fill-strong", className)}
    />
  );
}

export function SkeletonText({
  lines = 3,
  className,
}: {
  lines?: number;
  className?: string;
}) {
  const widths = ["w-3/4", "w-1/2", "w-2/3", "w-5/6", "w-1/3"];
  return (
    <div aria-hidden="true" className={cn("flex flex-col gap-3", className)}>
      {Array.from({ length: lines }, (_, i) => (
        <Skeleton key={i} className={cn("h-4 rounded-full", widths[i % widths.length])} />
      ))}
    </div>
  );
}

export function SkeletonCard({ className }: { className?: string }) {
  return (
    <div
      aria-hidden="true"
      className={cn(
        "rounded-card border border-line bg-surface p-5 sm:p-6",
        className
      )}
    >
      <Skeleton className="h-5 w-40 rounded-full" />
      <SkeletonText lines={3} className="mt-5" />
    </div>
  );
}
