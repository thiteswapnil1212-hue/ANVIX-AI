import { Skeleton, SkeletonCard } from "@/components/common/Skeleton";

/**
 * Dashboard loading shell (perf §4 + H-10): mirrors the REAL layout
 * — header, the full-width "Start building" panel, then the
 * Recent projects / ANVIX Agent two-panel grid — instead of the old
 * 3-card grid that matched nothing on the page. Shared skeleton
 * kit, no client-heavy imports.
 */
export default function Loading() {
  return (
    <div className="min-h-screen bg-background px-4 py-8">
      <div className="mx-auto max-w-7xl" role="status" aria-label="Loading dashboard">
        <Skeleton className="mb-3 h-6 w-40 rounded-full" />
        <Skeleton className="mb-2 h-9 w-64 rounded-full" />
        <Skeleton className="mb-8 h-4 w-80 max-w-full rounded-full" />
        <SkeletonCard className="mb-6 min-h-44" />
        <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-[1.55fr_0.85fr]">
          <SkeletonCard className="min-h-72" />
          <SkeletonCard className="min-h-72" />
        </div>
      </div>
    </div>
  );
}
