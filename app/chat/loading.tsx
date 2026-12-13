import { Skeleton, SkeletonText } from "@/components/common/Skeleton";

/**
 * Chat loading shell (perf §4): chat-canvas background + skeleton
 * message lines and input bar from the shared kit (H-10), mirroring
 * the real message column. Minimal — no client-heavy imports.
 */
export default function Loading() {
  return (
    <div className="flex min-h-screen flex-col bg-chat-canvas">
      <div
        className="mx-auto flex w-full max-w-5xl flex-1 flex-col justify-center gap-6 px-4 py-8"
        role="status"
        aria-label="Loading chat"
      >
        <SkeletonText lines={3} />
      </div>
      <div className="mx-auto w-full max-w-5xl px-4 pb-6">
        <Skeleton className="h-12 rounded-full" />
      </div>
    </div>
  );
}
