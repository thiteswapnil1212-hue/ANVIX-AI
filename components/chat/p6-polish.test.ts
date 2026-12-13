import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// P6 #11 affordances (2026-12-01, audit §2 #11): fake drag handle,
// 28px Preview/Code toggles, silent artifact Copy failure, silent
// Share create early return, "Cloud sync on" as a plan name,
// "Ctrl K" on macOS, collapse button junk inside the mobile drawer.
//
// No jsdom in this suite, so — like the P0b/P3/P5 tests — these pin
// the mechanism the live check verifies (phone + desktop probe).
const artifactViewer = readFileSync(
  new URL("./ArtifactViewer.tsx", import.meta.url),
  "utf8"
);
const chatLayout = readFileSync(
  new URL("./ChatLayout.tsx", import.meta.url),
  "utf8"
);
const chatSidebar = readFileSync(
  new URL("./ChatSidebar.tsx", import.meta.url),
  "utf8"
);
const sidebarFooter = readFileSync(
  new URL("./SidebarFooter.tsx", import.meta.url),
  "utf8"
);
const shareButton = readFileSync(
  new URL("../share/ShareButton.tsx", import.meta.url),
  "utf8"
);

test("P6 #11: no fake drag-handle pill in either mobile bottom sheet", () => {
  assert.ok(
    !chatLayout.includes("h-1 w-10 rounded-full bg-white/20"),
    "the decorative drag-handle pill must be gone from ChatLayout"
  );
});

test("P6 #11: artifact Preview/Code toggles are 44px tap targets", () => {
  assert.ok(
    artifactViewer.includes('size="lg"') &&
      artifactViewer.includes("tap-target"),
    "the Preview/Code toggle buttons must be 44px (Button size lg = h-11)"
  );
});

test("P6 #11: artifact Copy failure shows a message", () => {
  assert.ok(
    artifactViewer.includes("const [copyFailed, setCopyFailed]"),
    "ArtifactViewer must hold copyFailed state"
  );
  assert.ok(
    artifactViewer.includes(
      "Copy failed — select the code and copy manually."
    ),
    "the copy failure message must be verbatim"
  );
  assert.ok(
    !artifactViewer.includes(
      "// Clipboard unavailable: the Code tab still shows the source."
    ),
    "the old silent-catch comment must be gone"
  );
});

test("P6 #11: Share create early return sets a visible error", () => {
  const start = shareButton.indexOf("async function handleCreate()");
  assert.ok(start !== -1, "handleCreate must exist");
  const body = shareButton.slice(start, shareButton.indexOf("async function handleRevoke", start));
  assert.ok(
    body.includes('setError(\n        "Sharing is not set up on this deployment yet."'),
    "the early return must set a visible error"
  );
});

test("P6 #11: the footer shows sync status, never an invented plan", () => {
  assert.ok(
    !chatLayout.includes(
      'plan={authLoading ? "Checking your account…" : "Cloud sync on"}'
    ),
    "ChatLayout must not pass 'Cloud sync on' as the plan"
  );
  assert.ok(
    chatLayout.includes('plan=""'),
    "ChatLayout must pass an empty plan (no plan system exists)"
  );
  assert.ok(
    sidebarFooter.includes("syncLabel"),
    "SidebarFooter must render the sync label"
  );
  assert.ok(
    sidebarFooter.includes("bg-emerald-400"),
    "the sync status must carry its dot"
  );
});

test("P6 #11: the New-chat hint is ⌘K on macOS", () => {
  assert.ok(
    chatSidebar.includes('{isMac ? "⌘K" : "Ctrl K"}'),
    "the kbd hint must switch on the platform"
  );
  assert.ok(
    chatSidebar.includes("/Mac/.test(navigator.platform)"),
    "macOS detection must read navigator.platform"
  );
});

test("P6 #11: the collapse toggle is hidden in the mobile drawer", () => {
  assert.ok(
    chatSidebar.includes("hideCollapse"),
    "ChatSidebar must accept a hideCollapse prop"
  );
  assert.ok(
    chatSidebar.includes("{!hideCollapse && ("),
    "the collapse button must render only when not hidden"
  );
  assert.ok(
    chatLayout.includes("hideCollapse"),
    "ChatLayout must pass hideCollapse on the drawer instance"
  );
  // Exactly one instance hides it — the desktop sidebar keeps it.
  const count = (chatLayout.match(/hideCollapse/g) ?? []).length;
  assert.equal(count, 1, "only the mobile drawer instance hides collapse");
});
