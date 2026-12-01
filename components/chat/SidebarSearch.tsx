"use client";

import type { RefObject } from "react";
import { Search, X } from "lucide-react";

/**
 * Sidebar history search — extracted render-only from ChatSidebar
 * (P1 split). The `/` focus shortcut and the search itself still
 * live in ChatSidebar; this is only the input. No behaviour changed.
 */

interface SidebarSearchProps {
  query: string;
  onQueryChange: (value: string) => void;
  inputRef: RefObject<HTMLInputElement | null>;
}

export default function SidebarSearch({
  query,
  onQueryChange,
  inputRef,
}: SidebarSearchProps) {
  return (
    <label className="relative block">
      <Search
        className="
          pointer-events-none absolute left-3
          top-1/2 h-3.5 w-3.5
          -translate-y-1/2 text-zinc-500
        "
        aria-hidden="true"
      />

      <input
        ref={inputRef}
        type="search"
        value={query}
        onChange={(event) => onQueryChange(event.target.value)}
        placeholder="Search conversations  /"
        aria-label="Search conversations"
        className="
          w-full rounded-xl border
          border-[#2A2A2E] bg-[#151518]
          py-2.5 pl-9 pr-9 text-xs
          text-zinc-300 placeholder:text-zinc-500
          outline-none transition
          focus:border-[#D4AF37]/40
          focus:bg-[#1A1A1D]
          focus:ring-2 focus:ring-[#D4AF37]/[0.06]
        "
      />

      {query && (
        <button
          type="button"
          aria-label="Clear search"
          onClick={() => onQueryChange("")}
          className="
            absolute right-2 top-1/2
            flex h-6 w-6 -translate-y-1/2
            items-center justify-center
            rounded-md text-zinc-500
            transition hover:bg-[#303034]
            hover:text-zinc-200
          "
        >
          <X className="h-3.5 w-3.5" />
        </button>
      )}
    </label>
  );
}
