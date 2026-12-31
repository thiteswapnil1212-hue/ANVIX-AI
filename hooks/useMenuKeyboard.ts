import type { KeyboardEvent } from "react";

/**
 * Arrow-key navigation for menu / listbox / tree containers
 * (audit 2026-12-31 H2). Attach as the container's onKeyDown:
 * ArrowDown/ArrowUp move focus between the focusable items,
 * Home/End jump to the first/last. Items stay individually
 * tabbable, so this adds the promised keyboard behaviour
 * without a roving-tabindex rewrite.
 */
export function handleMenuKeyDown(event: KeyboardEvent<HTMLElement>) {
  const { key } = event;
  if (key !== "ArrowDown" && key !== "ArrowUp" && key !== "Home" && key !== "End") {
    return;
  }
  const items = Array.from(
    event.currentTarget.querySelectorAll<HTMLElement>(
      '[role="menuitem"]:not([disabled]), [role="option"]:not([disabled]), [role="treeitem"]:not([disabled])'
    )
  ).filter((el) => el.offsetParent !== null || el === document.activeElement);
  const focusable =
    items.length > 0
      ? items
      : Array.from(
          event.currentTarget.querySelectorAll<HTMLElement>(
            'button:not([disabled]), a[href]'
          )
        ).filter((el) => el.offsetParent !== null);
  if (focusable.length === 0) return;
  event.preventDefault();
  const current = focusable.indexOf(document.activeElement as HTMLElement);
  let next: number;
  if (key === "Home") next = 0;
  else if (key === "End") next = focusable.length - 1;
  else if (key === "ArrowDown") next = current < 0 ? 0 : (current + 1) % focusable.length;
  else next = current <= 0 ? focusable.length - 1 : current - 1;
  focusable[next]?.focus();
}
