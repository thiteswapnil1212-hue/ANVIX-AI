/**
 * H-11/H-18: the ONE main-navigation link list. Navbar (desktop +
 * mobile) and the chat SectionsMenu both map this array, so a link
 * change is one edit and the surfaces cannot drift.
 *
 * Settings is in the list (H-11: it was reachable only via the
 * account menu). Calendar is deliberately NOT: /calendar is a dead
 * end on this deployment ("not available yet"), so no nav item may
 * lead to it — decision-gated until the calendar build lands.
 */
export const NAV_LINKS = [
  { href: "/generate", label: "Generate" },
  { href: "/chat", label: "Chat" },
  { href: "/assistants", label: "Assistants" },
  { href: "/dashboard", label: "Dashboard" },
  { href: "/pricing", label: "Pricing" },
  { href: "/settings", label: "Settings" },
] as const;

export function isNavLinkActive(href: string, pathname: string): boolean {
  if (href === "/dashboard" || href === "/settings") {
    return pathname === href || pathname.startsWith(`${href}/`);
  }
  return pathname === href;
}
