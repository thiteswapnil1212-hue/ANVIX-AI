import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Q3 Pages (nav relabel): the Navbar link to /dashboard was labelled
// "Projects", promising a page that does not exist — there is no
// /projects route. The label is now "Dashboard"; the route is
// unchanged.
//
// No jsdom in this suite, so — like the auth tests — these pin the
// mechanism in source; the live check verifies the rendered nav.
const navbar = readFileSync(
  new URL("./Navbar.tsx", import.meta.url),
  "utf8"
);

test("Q3 Pages: the nav labels the /dashboard link 'Dashboard', not 'Projects'", () => {
  assert.ok(
    navbar.includes('{ href: "/dashboard", label: "Dashboard" }'),
    "the /dashboard nav link must be labelled Dashboard"
  );
  assert.ok(
    !navbar.includes('label: "Projects"'),
    "no nav link may still be labelled Projects"
  );
});

test("Q3 Pages: the relabel changes the label only — the route still points at /dashboard", () => {
  const links = navbar.slice(
    navbar.indexOf("const links = ["),
    navbar.indexOf("];", navbar.indexOf("const links = ["))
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
