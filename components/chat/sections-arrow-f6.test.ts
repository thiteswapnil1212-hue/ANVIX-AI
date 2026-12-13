import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// F6 (sections arrow, 2026-12-03): F3's gold arrow only opens the
// sidebar, which lists chats and Spaces — not the app's sections.
// From /chat there was no way to reach Home / Generate /
// Assistants / Dashboard / Calendar / Pricing: the global Navbar
// hides on /chat, the header logo was not a link, and the sidebar
// has no section links. F6 adds a gold sections arrow (ArrowUpRight)
// in the chat header in ALL four states plus a sections menu, and
// makes the ANVIX logo a link home.
//
// No jsdom in this suite, so — like the F3 tests — these pin the
// mechanism the live check verifies (phone + desktop probe: tap the
// gold diagonal arrow in the header, the menu lists the sections,
// one tap navigates out of chat).
const chatLayout = readFileSync(
  new URL("./ChatLayout.tsx", import.meta.url),
  "utf8"
);
const sectionsMenu = readFileSync(
  new URL("./SectionsMenu.tsx", import.meta.url),
  "utf8"
);
// H-11/H-18: routes now come from the one NAV_LINKS source.
const navLinks = readFileSync(
  new URL("../../lib/nav-links.ts", import.meta.url),
  "utf8"
);

function section(source: string, startMarker: string, endMarker: string) {
  const start = source.indexOf(startMarker);
  assert.ok(start !== -1, `must contain ${startMarker}`);
  const end = source.indexOf(endMarker, start);
  assert.ok(end !== -1, `must contain ${endMarker} after ${startMarker}`);
  return source.slice(start, end);
}

const EXPECTED_SECTIONS: Array<[string, string]> = [
  ["/", "Home"],
  ["/generate", "Generate"],
  ["/chat", "Chat"],
  ["/assistants", "Assistants"],
  ["/dashboard", "Dashboard"],
  ["/pricing", "Pricing"],
  ["/settings", "Settings"],
];

// A4 item 14: Calendar is out of the nav until the /calendar build
// lands — the page is a dead end today, so the menu must not list
// it. H-11 adds Settings: seven entries (Home + NAV_LINKS).
test("F6: the menu lists all sections plus Chat, with the real routes", () => {
  assert.ok(
    sectionsMenu.includes("NAV_LINKS.map"),
    "the menu must derive from the shared NAV_LINKS source"
  );
  const items = section(
    navLinks,
    "export const NAV_LINKS = [",
    "] as const;"
  );
  for (const [href, label] of EXPECTED_SECTIONS) {
    assert.ok(
      href === "/"
      ? sectionsMenu.includes('href: "/"') &&
        sectionsMenu.includes('label: "Home"')
      : items.includes(`href: "${href}"`) &&
        items.includes(`label: "${label}"`),
      `the menu must list ${label} (${href})`
    );
  }
  assert.ok(
    !items.includes('href: "/calendar"'),
    "the menu must not list Calendar until the /calendar build lands"
  );
  // NAV_LINKS entries; Home is prepended in SectionsMenu.
  assert.equal(
    (items.match(/href: "/g) ?? []).length,
    6,
    "NAV_LINKS must list exactly 6 entries (incl. Settings, excl. Calendar)"
  );
});

test("F6: the arrow is a gold 44px diagonal arrow, labelled, distinct from F3's", () => {
  const button = section(
    sectionsMenu,
    "<Button",
    ">\n        <ArrowUpRight"
  );
  assert.ok(
    button.includes('aria-label="Go to sections"'),
    "the sections arrow needs an accessible label"
  );
  assert.ok(
    button.includes('title="Go to sections"'),
    "the sections arrow needs a visible tooltip label"
  );
  assert.ok(
    button.includes('aria-haspopup="menu"'),
    "the sections arrow must declare it opens a menu"
  );
  assert.ok(
    button.includes('size="icon-lg"'),
    "the sections arrow must be a 44px (Button icon-lg = size-11) tap target"
  );
  assert.ok(
    button.includes("border-gold/40") &&
      button.includes("bg-gold/10") &&
      button.includes("text-gold-hover"),
    "the sections arrow must be gold on black like F3's"
  );
  assert.ok(
    sectionsMenu.includes("<ArrowUpRight"),
    "the sections arrow must use the ArrowUpRight 'go elsewhere' icon"
  );
  assert.ok(
    !sectionsMenu.includes("<PanelLeftOpen"),
    "the sections arrow must not reuse F3's sidebar icon"
  );
  assert.ok(
    sectionsMenu.includes("ArrowUpRight,"),
    "ArrowUpRight must be imported from lucide-react"
  );
});

test("F6: the arrow renders in the mobile header (sidebar closed)", () => {
  const header = section(chatLayout, "{/* MOBILE HEADER */}", "</header>");
  assert.ok(
    header.includes("<SectionsMenu />"),
    "the mobile header must render the sections arrow"
  );
});

test("F6: the arrow renders in the mobile drawer header (sidebar open)", () => {
  const drawer = section(
    chatLayout,
    "{/* MOBILE SIDEBAR */}",
    "{/* MAIN CHAT */}"
  );
  assert.ok(
    drawer.includes("<SectionsMenu />"),
    "the mobile drawer header must render the sections arrow — the drawer covers the mobile header"
  );
});

test("F6: the arrow renders in the desktop collapsed header", () => {
  const header = section(
    chatLayout,
    "{/* DESKTOP HEADER",
    "{/* F6: DESKTOP BAR"
  );
  assert.ok(
    header.includes("{sidebarCollapsed && ("),
    "the collapsed desktop bar must still be gated on the collapsed rail"
  );
  assert.ok(
    header.includes("<SectionsMenu"),
    "the collapsed desktop bar must render the sections arrow"
  );
  // (Its exact usage is <SectionsMenu align="left" /> — pinned by
  // the alignment test below, not the bare form.)
});

test("F6: the arrow renders in the desktop open-sidebar bar — it must NOT hide when the sidebar opens", () => {
  const bar = section(
    chatLayout,
    "{/* F6: DESKTOP BAR",
    "{/* MESSAGES + INPUT"
  );
  assert.ok(
    bar.includes("{!sidebarCollapsed && ("),
    "the open-sidebar desktop bar must render when the rail is NOT collapsed"
  );
  assert.ok(
    bar.includes("hidden") && bar.includes("md:flex"),
    "the open-sidebar desktop bar must be desktop-only"
  );
  assert.ok(
    bar.includes("<SectionsMenu />"),
    "the open-sidebar desktop bar must render the sections arrow"
  );
  assert.ok(
    !bar.includes("{openSidebarButton}"),
    "the open-sidebar bar must not show F3's arrow — the sidebar is already open"
  );
});

test("F6: the ANVIX logo links home in every header state", () => {
  const mobileHeader = section(
    chatLayout,
    "{/* MOBILE HEADER */}",
    "</header>"
  );
  const drawer = section(
    chatLayout,
    "{/* MOBILE SIDEBAR */}",
    "{/* MAIN CHAT */}"
  );
  const openBar = section(
    chatLayout,
    "{/* F6: DESKTOP BAR",
    "{/* MESSAGES + INPUT"
  );
  for (const [name, block] of [
    ["mobile header", mobileHeader],
    ["mobile drawer header", drawer],
    ["desktop open-sidebar bar", openBar],
  ] as const) {
    assert.ok(
      block.includes('href="/"'),
      `the ${name} logo must link home`
    );
    assert.ok(
      block.includes('aria-label="ANVIX AI home"'),
      `the ${name} logo link must be labelled`
    );
  }
});

test("F6: Chat is the current section — marked, not a dead link", () => {
  assert.ok(
    sectionsMenu.includes('aria-current="page"'),
    "the current section must carry aria-current=\"page\""
  );
  const currentAt = sectionsMenu.indexOf('aria-current="page"');
  const openTagAt = sectionsMenu.lastIndexOf("<span", currentAt);
  assert.ok(
    openTagAt !== -1 && currentAt - openTagAt < 400,
    "the aria-current mark must sit on a span (current section), not on a Link"
  );
  assert.ok(
    sectionsMenu.includes('role="menu"'),
    "the section list must be a menu"
  );
});

test("F6: the menu navigates with next/link and closes on selection", () => {
  assert.ok(
    sectionsMenu.includes('import Link from "next/link"'),
    "section navigation must use next/link"
  );
  const link = section(
    sectionsMenu,
    "<Link",
    "</Link>"
  );
  assert.ok(
    link.includes("href={item.href}"),
    "a menu item must navigate to its section route"
  );
  assert.ok(
    link.includes("onClick={closeMenu}"),
    "tapping a section must close the menu"
  );
});

test("F6: the menu closes on Escape and on an outside tap", () => {
  assert.ok(
    sectionsMenu.includes('event.key === "Escape"'),
    "Escape must close the menu"
  );
  assert.ok(
    sectionsMenu.includes('aria-label="Close sections menu"'),
    "a backdrop must close the menu on an outside tap"
  );
  assert.ok(
    sectionsMenu.includes("document.addEventListener(\"keydown\""),
    "the Escape handler must be a keydown listener"
  );
});

test("F6: the collapsed desktop bar opens its menu left-aligned — right-aligned would run off-screen", () => {
  const header = section(
    chatLayout,
    "{/* DESKTOP HEADER",
    "{/* F6: DESKTOP BAR"
  );
  assert.ok(
    header.includes('<SectionsMenu align="left" />'),
    "the collapsed bar's button sits at the far left, so its menu must open left-aligned"
  );
  assert.ok(
    sectionsMenu.includes('align === "left" ? "left-0" : "right-0"'),
    "the menu must support left alignment"
  );
  // Every other usage sits on the right, so the default stays right.
  const mobileHeader = section(
    chatLayout,
    "{/* MOBILE HEADER */}",
    "</header>"
  );
  assert.ok(
    mobileHeader.includes("<SectionsMenu />"),
    "the mobile header keeps the default right-aligned menu"
  );
});

test("F6: F3's sidebar arrow is untouched", () => {
  assert.ok(
    chatLayout.includes("const openSidebarButton = ("),
    "F3's arrow element must still exist"
  );
  assert.ok(
    chatLayout.includes("onClick={handleOpenSidebar}"),
    "F3's arrow must still be wired to handleOpenSidebar"
  );
  const mobileHeader = section(
    chatLayout,
    "{/* MOBILE HEADER */}",
    "</header>"
  );
  assert.ok(
    mobileHeader.indexOf("{openSidebarButton}") <
      mobileHeader.indexOf("<Menu"),
    "the mobile header must keep the F3 arrow before the Menu button"
  );
});
