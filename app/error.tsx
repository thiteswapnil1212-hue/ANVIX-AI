"use client";

import { Button } from "@/components/ui/button";
/**
 * Global error shell (perf §4): a render crash shows a retry UI,
 * not a blank page. Must be a Client Component (it uses reset()).
 */
export default function Error({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h2 className="text-xl font-semibold text-white">
          Something went wrong
        </h2>
        <p className="mt-2 text-sm text-white/60">
          {error.message || "An unexpected error occurred. Please try again."}
        </p>
        <Button variant="secondary"
          type="button"
          onClick={() => reset()}
          className="mt-6 rounded-full"
        >
          Try again
        </Button>
      </div>
    </div>
  );
}
