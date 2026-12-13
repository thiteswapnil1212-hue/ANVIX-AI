import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Q3 Pages (nav relabel): the Navbar link to /dashboard was labelled
// "Projects", promising a page that does not exist — there is no
// /projects route. The label is now "Dashboard"; the route is
// unchanged.
//
// Q3 header bleed: page content showed through the sticky header /
// nav pill while scrolling — the header was bg-black/85, so 15% of
// the scrolling page bled through.
//
// No jsdom in this suite, so — like the auth tests — these pin the
// mechanism in source; the live check verifies the rendered nav.
const navbar = readFileSync(new URL("./Navbar.tsx", import.meta.url), "utf8");
// H-11/H-18: the link list moved to the one NAV_LINKS source.
const navLinks = readFileSync(
  new URL("../../lib/nav-links.ts", import.meta.url),
  "utf8"
);

test("Q3 Pages: the nav labels the /dashboard link 'Dashboard', not 'Projects'", () => {
  assert.ok(
    navLinks.includes('{ href: "/dashboard", label: "Dashboard" }'),
    "the /dashboard nav link must be labelled Dashboard"
  );
  assert.ok(
    !navLinks.includes('label: "Projects"'),
    "no nav link may still be labelled Projects"
  );
});

test("Q3 Pages: the relabel changes the label only — the route still points at /dashboard", () => {
  const links = navLinks.slice(
    navLinks.indexOf("export const NAV_LINKS = ["),
    navLinks.indexOf("] as const;", navLinks.indexOf("export const NAV_LINKS = ["))
  );
  assert.ok(
    links.includes('href: "/dashboard"'),
    "the link must still point at /dashboard"
  );
  assert.ok(
    !links.includes("/projects"),
    "the nav must not point at a /projects route"
  );
});

test("Q3 header: sticky header has a solid opaque background, not a translucent one", () => {
  const header = navbar.match(/<header[\s\S]*?className=\{`([^`]*)\}/);
  assert.ok(header, "the Navbar must render a sticky header");
  const classes = header[1];
  assert.ok(classes.includes("sticky top-0"), "the header must stay sticky");
  assert.ok(
    classes.includes("bg-black ") || classes.endsWith("bg-black"),
    "the header background must be solid bg-black so scrolling page content cannot show through it"
  );
  assert.ok(
    !/bg-black\/\d+/.test(classes),
    "the header must not use a translucent bg-black/<opacity> — that is the bleed the QA caught"
  );
});

test("Q3 header: sticky header keeps backdrop blur as defence-in-depth", () => {
  assert.ok(
    navbar.includes("backdrop-blur"),
    "the sticky header must keep backdrop blur alongside the solid background, per the fix plan"
  );
});

test("Q3 header: layout and theme untouched by the bleed fix", () => {
  assert.ok(
    navbar.includes("sticky top-0 z-50"),
    "the header must stay a sticky top bar above page content"
  );
  assert.ok(
    navbar.includes("border-line-soft"),
    "the header must keep its hairline border (H-01 line-soft token)"
  );
  assert.ok(
    navbar.includes("bg-fill-soft"),
    "the inner nav pill keeps its existing treatment (H-01 fill-soft token) — it now sits over the opaque header, so it can no longer leak page content"
  );
});
