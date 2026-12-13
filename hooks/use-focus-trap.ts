"use client";

import { useEffect, type RefObject } from "react";

/**
 * H-29: shared focus trap for modal dialogs, extracted from
 * ModelGuide (the one dialog that trapped correctly). While
 * `active`:
 * - focus moves to `initialFocusRef` (or the first focusable
 *   element inside the container),
 * - Tab / Shift+Tab wrap inside the container,
 * - Escape calls `onEscape` (when provided),
 * - on cleanup, focus returns to whatever had it before.
 */
export function useFocusTrap({
  containerRef,
  active,
  onEscape,
  initialFocusRef,
}: {
  containerRef: RefObject<HTMLElement | null>;
  active: boolean;
  onEscape?: () => void;
  initialFocusRef?: RefObject<HTMLElement | null>;
}) {
  useEffect(() => {
    if (!active) return;
    const previousFocus = document.activeElement as HTMLElement | null;

    const focusableIn = () =>
      containerRef.current
        ? Array.from(
            containerRef.current.querySelectorAll<HTMLElement>(
              'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [href], [tabindex]:not([tabindex="-1"])'
            )
          ).filter((el) => el.offsetParent !== null || el === document.activeElement)
        : [];

    (initialFocusRef?.current ?? focusableIn()[0])?.focus();

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && onEscape) {
        event.preventDefault();
        onEscape();
        return;
      }
      if (event.key !== "Tab" || !containerRef.current) return;
      const focusable = focusableIn();
      if (!focusable.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      } else if (!containerRef.current.contains(document.activeElement)) {
        event.preventDefault();
        first.focus();
      }
    }

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      previousFocus?.focus();
    };
  }, [active, containerRef, initialFocusRef, onEscape]);
}
