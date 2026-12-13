"use client";

import ErrorShell from "@/components/common/ErrorShell";

/**
 * Chat error shell (perf §4): a render crash in chat shows a retry
 * UI, not a blank page. Must be a Client Component (it uses reset()).
 * H-09: renders the shared ErrorShell on the chat canvas.
 */
export default function Error(props: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <ErrorShell
      title="The chat could not be loaded"
      className="bg-chat-canvas"
      {...props}
    />
  );
}
