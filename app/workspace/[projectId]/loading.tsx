import { Skeleton, SkeletonText } from "@/components/common/Skeleton";

/**
 * Workspace loading shell (perf §4): file-sidebar + preview-pane
 * skeletons from the shared kit (H-10). Minimal — no client-heavy
 * imports.
 */
export default function Loading() {
  return (
    <div className="flex min-h-screen bg-background">
      <div className="hidden w-64 shrink-0 flex-col gap-3 border-r border-line-soft p-4 md:flex">
        <SkeletonText lines={3} />
      </div>
      <div className="flex-1 p-4" role="status" aria-label="Loading workspace">
        <Skeleton className="h-full min-h-[70vh] rounded-card" />
      </div>
    </div>
  );
}
