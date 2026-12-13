"use client";

import { Button } from "@/components/ui/button";

/**
 * H-09: the ONE error shell. app/error.tsx, app/chat/error.tsx and
 * app/generate/error.tsx were three near-identical copies with the
 * same crash and an inconsistent retry button; they now render this
 * with their own title (and chat's canvas background).
 */
export default function ErrorShell({
  title,
  error,
  reset,
  className = "bg-background",
}: {
  title: string;
  error: Error & { digest?: string };
  reset: () => void;
  className?: string;
}) {
  return (
    <div
      className={`flex min-h-screen items-center justify-center px-4 ${className}`}
    >
      <div className="max-w-md text-center">
        <h2 className="text-xl font-semibold text-white">{title}</h2>
        <p className="mt-2 text-sm text-zinc-400">
          {error.message || "An unexpected error occurred. Please try again."}
        </p>
        <Button
          variant="secondary"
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
