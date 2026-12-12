import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// F3 (mic polish, 2026-12-03): the global Navbar hides on /chat and
// the only way to open the sidebar was the small hamburger (Menu)
// button in the mobile header — on desktop the sidebar just
// collapses to a 68px rail with its own icon-only Expand button.
// The user asked for an explicit ARROW that opens the side section.
//
// No jsdom in this suite, so — like the P0b/P3/P5/P6 tests — these
// pin the mechanism the live check verifies (phone + desktop probe:
// tap the gold arrow, the drawer / full sidebar opens).
const chatLayout = readFileSync(
  new URL("./ChatLayout.tsx", import.meta.url),
  "utf8"
);
const chatSidebar = readFileSync(
  new URL("./ChatSidebar.tsx", import.meta.url),
  "utf8"
);
// The focus ring now comes from the design-system Button base
// (C-03 migration), not from the arrow's own classes.
const buttonComponent = readFileSync(
  new URL("../ui/button.tsx", import.meta.url),
  "utf8"
);

function section(source: string, startMarker: string, endMarker: string) {
  const start = source.indexOf(startMarker);
  assert.ok(start !== -1, `must contain ${startMarker}`);
  const end = source.indexOf(endMarker, start);
  assert.ok(end !== -1, `must contain ${endMarker} after ${startMarker}`);
  return source.slice(start, end);
}

test("F3: the arrow button exists, is an arrow (not a hamburger), and is labelled", () => {
  const button = section(
    chatLayout,
    "const openSidebarButton = (",
    ");\n\n  return ("
  );
  assert.ok(
    button.includes('aria-label="Open sidebar"'),
    "the arrow needs an accessible label"
  );
  assert.ok(
    button.includes('title="Open sidebar"'),
    "the arrow needs a visible tooltip label"
  );
  assert.ok(
    button.includes("<PanelLeftOpen"),
    "the arrow must use the PanelLeftOpen panel-arrow icon"
  );
  assert.ok(
    !button.includes("<Menu"),
    "the arrow must not be another hamburger"
  );
  assert.ok(
    chatLayout.includes("PanelLeftOpen,"),
    "PanelLeftOpen must be imported from lucide-react"
  );
});

test("F3: the arrow is a 44px gold-on-black target", () => {
  const button = section(
    chatLayout,
    "const openSidebarButton = (",
    ");\n\n  return ("
  );
  assert.ok(
    button.includes('size="icon-lg"'),
    "the arrow must be a 44px (Button icon-lg = size-11) tap target"
  );
  assert.ok(
    button.includes("border-gold/40"),
    "the arrow border must be gold"
  );
  assert.ok(
    button.includes("bg-gold/10"),
    "the arrow background must be gold-tinted black"
  );
  assert.ok(
    button.includes("text-gold-hover"),
    "the arrow icon must be gold"
  );
  assert.ok(
    buttonComponent.includes("focus-visible:ring-gold/70"),
    "the arrow focus ring must be gold (provided by the design-system Button base)"
  );
});

test("F3: the arrow opens the mobile drawer AND the desktop collapsed rail", () => {
  const handler = section(
    chatLayout,
    "const handleOpenSidebar = useCallback(() => {",
    "}, []);"
  );
  assert.ok(
    handler.includes("setSidebarOpen(true);"),
    "the arrow must open the mobile drawer"
  );
  assert.ok(
    handler.includes("setSidebarCollapsed(false);"),
    "the arrow must expand the desktop collapsed rail"
  );
  const button = section(
    chatLayout,
    "const openSidebarButton = (",
    ");\n\n  return ("
  );
  assert.ok(
    button.includes("onClick={handleOpenSidebar}"),
    "the arrow must be wired to handleOpenSidebar"
  );
});

test("F3: mobile header keeps the Menu button and gains the arrow before it", () => {
  const header = section(chatLayout, "{/* MOBILE HEADER */}", "</header>");
  assert.ok(
    header.includes("{openSidebarButton}"),
    "the mobile header must render the arrow"
  );
  const arrowAt = header.indexOf("{openSidebarButton}");
  const menuAt = header.indexOf("<Menu");
  assert.ok(menuAt !== -1, "the mobile header must keep the Menu button");
  assert.ok(
    arrowAt < menuAt,
    "the arrow must come before the Menu button — it is the primary affordance"
  );
  assert.ok(
    header.includes("onClick={() => setSidebarOpen(true)}"),
    "the Menu button must still open the drawer"
  );
  // P2-3: the two header buttons must not share an accessible
  // name — the arrow keeps "Open sidebar" (pinned above) and the
  // hamburger gets its own label. The arrow is rendered via the
  // {openSidebarButton} variable, so its label text is not in this
  // section: no second "Open sidebar" may appear here.
  assert.ok(
    header.includes('aria-label="Open menu"'),
    "the Menu button needs its own accessible label"
  );
  assert.ok(
    !header.includes('aria-label="Open sidebar"'),
    "the mobile header must not carry a second 'Open sidebar' label"
  );
});

test("F3: desktop header renders the arrow only while the rail is collapsed", () => {
  const header = section(
    chatLayout,
    "{/* DESKTOP HEADER",
    "{/* MESSAGES + INPUT"
  );
  assert.ok(
    header.includes("{sidebarCollapsed && ("),
    "the desktop header must render only when the rail is collapsed"
  );
  assert.ok(
    header.includes("hidden") && header.includes("md:flex"),
    "the desktop header must be desktop-only"
  );
  assert.ok(
    header.includes("{openSidebarButton}"),
    "the desktop header must render the arrow"
  );
  assert.ok(
    header.includes("h-11"),
    "the desktop header must be a slim 44px bar"
  );
});

test("F3: the sidebar's own collapse/expand control is untouched", () => {
  assert.ok(
    chatSidebar.includes('aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}'),
    "ChatSidebar must keep its own Expand/Collapse button"
  );
  assert.ok(
    chatSidebar.includes("onCollapse?: (collapsed: boolean) => void;"),
    "ChatSidebar must still accept the onCollapse callback"
  );
  assert.ok(
    chatLayout.includes("onCollapse={setSidebarCollapsed}"),
    "ChatLayout must still pass setSidebarCollapsed into the sidebar"
  );
});
