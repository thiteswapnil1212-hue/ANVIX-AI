import { Skeleton } from "@/components/common/Skeleton";

/**
 * Generate loading shell (perf §4): background + skeleton prompt box
 * from the shared kit (H-10). Minimal — no client-heavy imports.
 */
export default function Loading() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="w-full max-w-2xl" role="status" aria-label="Loading generator">
        <Skeleton className="mx-auto mb-6 h-4 w-48 rounded-full" />
        <Skeleton className="h-32 rounded-card" />
      </div>
    </div>
  );
}
