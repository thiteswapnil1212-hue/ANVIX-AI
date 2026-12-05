"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  ArrowUpRight,
  Bot,
  CalendarDays,
  ChevronRight,
  Home,
  LayoutDashboard,
  MessageSquare,
  Sparkles,
  Tag,
  type LucideIcon,
} from "lucide-react";

/**
 * F6 (sections arrow, 2026-12-03): the global Navbar hides on /chat
 * and F3's arrow only opens the sidebar — which lists chats and
 * Spaces, not the app's other sections. From /chat there was no way
 * to reach Generate / Assistants / Dashboard / Calendar / Pricing /
 * Home. This menu is that way out: a gold arrow in the chat header
 * (rendered in every header state — mobile + desktop, sidebar open
 * + collapsed) that opens the section list. Chat is the current
 * section, so it renders marked as current, not as a dead link.
 *
 * Behaviour follows the Navbar's account menu: a fixed backdrop
 * closes it on an outside tap, Escape closes it, and selecting a
 * section navigates (next/link) and closes the menu.
 *
 * The section list + routes mirror Navbar's `links` (the canonical
 * source), with Home (`/`) first. Order matches the Navbar's
 * relative order: Home, Generate, Chat, Assistants, Dashboard,
 * Calendar, Pricing.
 */
export type SectionsNavItem = {
  href: string;
  label: string;
  icon: LucideIcon;
};

export const SECTIONS_NAV_ITEMS: SectionsNavItem[] = [
  { href: "/", label: "Home", icon: Home },
  { href: "/generate", label: "Generate", icon: Sparkles },
  { href: "/chat", label: "Chat", icon: MessageSquare },
  { href: "/assistants", label: "Assistants", icon: Bot },
  { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard },
  { href: "/calendar", label: "Calendar", icon: CalendarDays },
  { href: "/pricing", label: "Pricing", icon: Tag },
];

function isCurrentSection(href: string, pathname: string): boolean {
  if (href === "/dashboard") {
    return pathname === "/dashboard" || pathname.startsWith("/dashboard/");
  }
  return pathname === href;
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
      <button
        type="button"
        onClick={() => setMenuOpen((open) => !open)}
        aria-expanded={menuOpen}
        aria-haspopup="menu"
        aria-label="Go to sections"
        title="Go to sections"
        className="
          flex
          h-11
          w-11
          items-center
          justify-center
          rounded-xl
          border
          border-[#D4AF37]/40
          bg-[#D4AF37]/10
          text-[#E9C96B]
          transition
          hover:border-[#D4AF37]/60
          hover:bg-[#D4AF37]/20
          hover:text-[#F2CA50]
          focus-visible:outline-none
          focus-visible:ring-2
          focus-visible:ring-[#D4AF37]/60
        "
      >
        <ArrowUpRight className="h-5 w-5" aria-hidden="true" />
      </button>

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
            aria-label="Sections"
            className={`absolute top-full z-50 mt-2 w-64 rounded-xl border border-white/[0.09] bg-[#121214] p-2 shadow-[0_15px_40px_rgba(0,0,0,0.45)] ${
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
                    className="flex min-h-10 cursor-default items-center justify-between rounded-lg bg-white/[0.08] px-3 text-sm font-medium text-white"
                  >
                    <span className="flex items-center gap-2.5">
                      <Icon
                        className="h-4 w-4 text-[#D4AF37]"
                        aria-hidden="true"
                        strokeWidth={1.8}
                      />
                      {item.label}
                    </span>
                    <span
                      aria-hidden="true"
                      className="h-1.5 w-1.5 rounded-full bg-[#D4AF37]"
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
                  className="flex min-h-10 items-center justify-between rounded-lg px-3 text-sm font-medium text-zinc-200 transition-colors hover:bg-white/[0.06] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#D4AF37]/70"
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
                    className="h-4 w-4 text-zinc-600"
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
