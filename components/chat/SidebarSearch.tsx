"use client";

import type { RefObject } from "react";
import { Search, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { TextInput } from "@/components/ui/text-input";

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
          top-1/2 h-4 w-4
          -translate-y-1/2 text-zinc-400
        "
        aria-hidden="true"
      />

      {/* UX item 3: type="text" (with inputMode="search"), not
          type="search" — the native search cancel button rendered
          a second × next to the custom clear button below. The
          custom button is the single clear control. */}
      <TextInput
        ref={inputRef}
        type="text"
        inputMode="search"
        autoComplete="off"
        spellCheck={false}
        value={query}
        onChange={(event) => onQueryChange(event.target.value)}
        placeholder="Search conversations  /"
        aria-label="Search conversations"
        className="rounded-xl bg-surface-2 py-2.5 pl-9 pr-9 text-small text-zinc-200 focus:bg-surface-3"
      />

      {query && (
        <Button variant="ghost" size="icon-sm"
          type="button"
          aria-label="Clear search"
          onClick={() => onQueryChange("")}
          className="absolute right-2 top-1/2 -translate-y-1/2 text-zinc-400 hover:bg-[#303034] hover:text-zinc-200"
        >
          <X className="h-4 w-4" />
        </Button>
      )}
    </label>
  );
}
