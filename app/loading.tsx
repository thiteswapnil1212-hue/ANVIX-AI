import { Skeleton } from "@/components/common/Skeleton";

/**
 * Global loading shell (perf §4): shown while a route segment loads.
 * Minimal by design — same background colour + a pulsing placeholder
 * from the shared skeleton kit (H-10). No client-heavy imports.
 */
export default function Loading() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-background">
      <div className="flex flex-col items-center gap-4" role="status" aria-label="Loading">
        <Skeleton className="h-3 w-3 rounded-full" />
        <Skeleton className="h-3 w-40 rounded-full" />
      </div>
    </div>
  );
}
