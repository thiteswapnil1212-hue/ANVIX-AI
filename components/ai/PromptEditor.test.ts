import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Audit A5 item 24: a signed-out visitor's typed prompt was lost on
// the trip to /auth — it lived only in useState, and the landing
// unmounts on navigation. The fix stashes it in sessionStorage
// before the redirect and restores it on mount. No jsdom in this
// suite, so — like the P0b/P3/P5/P6 source-pin tests — these pin the
// mechanism in source; the live check verifies the behaviour (type
// a prompt logged out, click Generate, sign in, the box is pre-filled).
const editor = readFileSync(
  new URL("./PromptEditor.tsx", import.meta.url),
  "utf8"
);

test("A5 item 24: the prompt is stashed in sessionStorage before the /auth redirect", () => {
  assert.ok(
    editor.includes('const PENDING_PROMPT_KEY = "anvix.landingPrompt"'),
    "the stash key must be a named constant, distinct from the /generate prefill key"
  );
  assert.ok(
    editor.includes('sessionStorage.setItem(PENDING_PROMPT_KEY, trimmedPrompt)'),
    "handleGenerate must stash the trimmed prompt before redirecting a signed-out visitor"
  );
  assert.ok(
    editor.includes('router.push("/auth?next=/")'),
    "the redirect must still go to /auth with next=/"
  );
  // The stash must come before the redirect in the !user branch.
  const stashAt = editor.indexOf(
    "sessionStorage.setItem(PENDING_PROMPT_KEY, trimmedPrompt)"
  );
  const redirectAt = editor.indexOf('router.push("/auth?next=/")');
  assert.ok(
    stashAt !== -1 && redirectAt !== -1 && stashAt < redirectAt,
    "the stash must run before the redirect, or the prompt is lost"
  );
});

test("A5 item 24: the stashed prompt is restored once on mount and cleared", () => {
  assert.ok(
    editor.includes("sessionStorage.getItem(PENDING_PROMPT_KEY)"),
    "the editor must read the stash on mount"
  );
  assert.ok(
    editor.includes("sessionStorage.removeItem(PENDING_PROMPT_KEY)"),
    "the stash must be cleared on read so a later visit starts empty"
  );
  assert.ok(
    editor.includes("setPrompt(pending.slice(0, MAX_CHARS))"),
    "the restored prompt must be capped at MAX_CHARS like typed input"
  );
  assert.ok(
    !editor.includes("stays in the box for when they come back"),
    "the stale comment claiming the prompt survives in useState must be gone"
  );
});
