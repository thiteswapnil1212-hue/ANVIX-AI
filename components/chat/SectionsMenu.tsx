"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  ArrowUpRight,
  Bot,
  ChevronRight,
  Home,
  LayoutDashboard,
  MessageSquare,
  Settings,
  Sparkles,
  Tag,
  type LucideIcon,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { NAV_LINKS, isNavLinkActive } from "@/lib/nav-links";
import { handleMenuKeyDown } from "@/hooks/useMenuKeyboard";

/**
 * F6 (sections arrow, 2026-12-03): the global Navbar hides on /chat
 * and F3's arrow only opens the sidebar — which lists chats and
 * Spaces, not the app's other sections. From /chat there was no way
 * to reach Generate / Assistants / Dashboard / Pricing /
 * Home. This menu is that way out: a gold arrow in the chat header
 * (rendered in every header state — mobile + desktop, sidebar open
 * + collapsed) that opens the section list. Chat is the current
 * section, so it renders marked as current, not as a dead link.
 *
 * Behaviour follows the Navbar's account menu: a fixed backdrop
 * closes it on an outside tap, Escape closes it, and selecting a
 * section navigates (next/link) and closes the menu.
 *
 * H-11/H-12/H-18: the section list derives from the one NAV_LINKS
 * source (lib/nav-links, incl. Settings; Calendar decision-gated
 * there as a dead-end route), with Home (`/`) first.
 *
 * UX lane item 13 (2026-12-13): on desktop lg+ the chat headers
 * now render all six NAV_LINKS inline (sidebar open AND
 * collapsed), so ChatLayout hides this menu at lg+ — it remains
 * the wayfinding control on mobile and md widths, where no
 * inline nav fits.
 */
export type SectionsNavItem = {
  href: string;
  label: string;
  icon: LucideIcon;
};

const SECTION_ICONS: Record<string, LucideIcon> = {
  "/generate": Sparkles,
  "/chat": MessageSquare,
  "/assistants": Bot,
  "/dashboard": LayoutDashboard,
  "/pricing": Tag,
  "/settings": Settings,
};

export const SECTIONS_NAV_ITEMS: SectionsNavItem[] = [
  { href: "/", label: "Home", icon: Home },
  ...NAV_LINKS.map((link) => ({
    href: link.href,
    label: link.label,
    icon: SECTION_ICONS[link.href] ?? Sparkles,
  })),
];

function isCurrentSection(href: string, pathname: string): boolean {
  return href === "/" ? pathname === "/" : isNavLinkActive(href, pathname);
}

// The menu opens right-aligned under its button by default (the
// button sits on the right in the mobile header, the drawer header
// and the open-sidebar desktop bar). In the collapsed desktop bar
// the button sits at the far LEFT — a right-aligned 256px menu
// there would run off the left edge of the screen — so that usage
// passes align="left". Caught by the standalone preview render.
export default function SectionsMenu({
  align = "right",
}: {
  align?: "left" | "right";
}) {
  const pathname = usePathname();
  const [menuOpen, setMenuOpen] = useState(false);

  const closeMenu = useCallback(() => {
    setMenuOpen(false);
  }, []);

  // Escape closes the menu (Navbar account-menu pattern).
  useEffect(() => {
    if (!menuOpen) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        closeMenu();
      }
    };

    document.addEventListener("keydown", handleKeyDown);

    return () => {
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [menuOpen, closeMenu]);

  return (
    <div className="relative">
      <Button variant="ghost" size="icon-lg"
        type="button"
        onClick={() => setMenuOpen((open) => !open)}
        aria-expanded={menuOpen}
        aria-haspopup="menu"
        aria-label="Go to sections"
        title="Go to sections"
        className="border-gold/40 bg-gold/10 text-gold-hover hover:border-gold/70 hover:bg-gold/20 hover:text-gold-hover"
      >
        <ArrowUpRight className="h-5 w-5" aria-hidden="true" />
      </Button>

      {menuOpen && (
        <>
          <button
            type="button"
            aria-label="Close sections menu"
            tabIndex={-1}
            onClick={closeMenu}
            className="fixed inset-0 z-40 cursor-default"
          />
          <div
            role="menu"
          onKeyDown={handleMenuKeyDown}
            aria-label="Sections"
            className={`absolute top-full z-50 mt-2 w-64 rounded-xl border border-line bg-surface p-2 shadow-popover ${
              align === "left" ? "left-0" : "right-0"
            }`}
          >
            {SECTIONS_NAV_ITEMS.map((item) => {
              const current = isCurrentSection(item.href, pathname);
              const Icon = item.icon;

              // Current section: marked, not a dead link — tapping
              // it just closes the menu (you are already here).
              if (current) {
                return (
                  <span
                    key={item.href}
                    role="menuitem"
                    aria-current="page"
                    onClick={closeMenu}
                    className="flex min-h-11 cursor-default items-center justify-between rounded-lg bg-fill-strong px-3 text-sm font-medium text-white"
                  >
                    <span className="flex items-center gap-2.5">
                      <Icon
                        className="h-4 w-4 text-gold"
                        aria-hidden="true"
                        strokeWidth={1.8}
                      />
                      {item.label}
                    </span>
                    <span
                      aria-hidden="true"
                      className="h-1.5 w-1.5 rounded-full bg-gold"
                    />
                  </span>
                );
              }

              return (
                <Link
                  key={item.href}
                  href={item.href}
                  role="menuitem"
                  onClick={closeMenu}
                  className="flex min-h-11 items-center justify-between rounded-lg px-3 text-sm font-medium text-zinc-200 transition-colors hover:bg-fill hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-gold/70"
                >
                  <span className="flex items-center gap-2.5">
                    <Icon
                      className="h-4 w-4 text-zinc-400"
                      aria-hidden="true"
                      strokeWidth={1.8}
                    />
                    {item.label}
                  </span>
                  <ChevronRight
                    aria-hidden="true"
                    className="h-4 w-4 text-zinc-400"
                    strokeWidth={1.8}
                  />
                </Link>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}
