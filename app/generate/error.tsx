"use client";

import ErrorShell from "@/components/common/ErrorShell";

/**
 * Generate error shell (perf §4): a render crash on the generate page
 * shows a retry UI, not a blank page. Must be a Client Component (it
 * uses reset()). H-09: renders the shared ErrorShell.
 */
export default function Error(props: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return <ErrorShell title="The generator could not be loaded" {...props} />;
}
