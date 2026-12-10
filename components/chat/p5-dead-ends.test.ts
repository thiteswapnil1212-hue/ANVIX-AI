import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// P5 dead ends (2026-12-01, audit #6-#9): delete with no confirm
// and a silent cloud failure, a usage chip that goes stale then
// vanishes, a mic denial misread as a model failure, a Listen
// button that locks out after one error, templates that send with
// {{...}} placeholders, a Forget-key button that forgets nothing,
// Share hidden on mobile, a research cap learned only after
// sending, and caps advertised as hard guarantees.
//
// No jsdom in this suite, so the browser probe is the real proof;
// these tests pin the mechanism the probe verifies, so a later edit
// cannot silently break it.
const threadRow = readFileSync(
  new URL("./ThreadRow.tsx", import.meta.url),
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
const voiceButton = readFileSync(
  new URL("../voice/VoiceChatButton.tsx", import.meta.url),
  "utf8"
);
const listenButton = readFileSync(
  new URL("./ListenButton.tsx", import.meta.url),
  "utf8"
);
const chatInput = readFileSync(
  new URL("./ChatInput.tsx", import.meta.url),
  "utf8"
);
const comparePanel = readFileSync(
  new URL("./ComparePanel.tsx", import.meta.url),
  "utf8"
);
const shareButton = readFileSync(
  new URL("../share/ShareButton.tsx", import.meta.url),
  "utf8"
);
const imagePanel = readFileSync(
  new URL("./ImagePanel.tsx", import.meta.url),
  "utf8"
);

// #6 — delete confirmation (ThreadRow, two-tap inline confirm)
test("P5 #6: delete is a two-tap inline confirm, not an instant delete", () => {
  assert.ok(
    threadRow.includes("Delete this chat?"),
    "the armed confirm must ask 'Delete this chat?'"
  );
  assert.ok(
    threadRow.includes("Yes, delete"),
    "the confirm must offer a Yes button"
  );
  assert.ok(
    threadRow.includes("setConfirmingDelete(true)"),
    "the first tap must arm the confirm, not delete"
  );
  assert.ok(
    threadRow.includes("onDelete(thread.id);"),
    "only the armed Yes tap may call onDelete"
  );
  assert.ok(
    threadRow.includes("if (!menuOpen && confirmingDelete)"),
    "closing the menu must disarm the confirm"
  );
  assert.ok(
    !threadRow.includes('onClick={() => {\n                onDelete(thread.id);'),
    "the old direct delete-on-tap handler must be gone"
  );
});

// #6 — cloud delete retry + visible failure (ChatLayout sync effect)
test("P5 #6: a failed cloud delete keeps the id and shows an error", () => {
  // Reliability (2026-12-10): the flush delete loop soft-deletes
  // now (migration 0037) — the retry/outcome contract is unchanged,
  // only the callee changed.
  assert.ok(
    chatLayout.includes("const deleted = await softDeleteCloudConversation("),
    "the sync effect must read the delete outcome"
  );
  assert.ok(
    chatLayout.includes("if (deleted) {"),
    "the id must only be forgotten when the delete landed"
  );
  assert.ok(
    chatLayout.includes("Couldn't delete a chat from the cloud"),
    "a failed delete must surface a visible error"
  );
  assert.ok(
    chatLayout.includes('role="alert"'),
    "the sync error must render as an alert banner"
  );
  assert.ok(
    chatLayout.includes("setSyncError(null), 10_000"),
    "the banner must auto-clear"
  );
});

// #7 — usage chip refreshes after a send (nonce threading).
// P2-28 superseded the old success-only gate: a stopped or failed
// send can still move the count, so the finally bumps the nonce on
// every send completion, not only on success.
test("P5 #7: usage chip refetches after a send via the nonce", () => {
  assert.ok(
    chatLayout.includes("const [usageRefreshNonce, setUsageRefreshNonce]"),
    "ChatLayout must own the refresh nonce"
  );
  assert.ok(
    !chatLayout.includes("sendSucceeded"),
    "no success-only gate may arm the bump — P2-28 refreshes on stop/fail too"
  );
  assert.ok(
    chatLayout.includes("setUsageRefreshNonce((nonce) => nonce + 1);"),
    "the finally must bump the nonce on every send completion"
  );
  assert.ok(
    chatLayout.includes("usageRefreshNonce={usageRefreshNonce}"),
    "ChatLayout must pass the nonce to the sidebar"
  );
  assert.ok(
    chatSidebar.includes(
      "usageRefreshKey={`${activeThread}:${usageRefreshNonce}`}"
    ),
    "the footer key must combine thread and nonce"
  );
});

// #7 — S1 redesign: a down meter gets a muted label + Retry, and
// loading gets a skeleton — never a permanent dead pill, never an
// error flash before the first fetch answers.
test("P5 #7: a down meter renders a retryable failure, loading a skeleton", () => {
  assert.ok(
    sidebarFooter.includes("Usage unavailable"),
    "the failure state must keep the muted unavailable label"
  );
  assert.ok(
    sidebarFooter.includes("Retry"),
    "the failure state must offer an inline retry"
  );
  assert.ok(
    sidebarFooter.includes("onRetry={retry}"),
    "the retry button must be wired to a refetch"
  );
  assert.ok(
    sidebarFooter.includes("if (!loaded)"),
    "the skeleton must render while the first fetch is in flight"
  );
  assert.ok(
    sidebarFooter.includes("animate-pulse"),
    "the loading state must be a shimmer/skeleton, not error text"
  );
  assert.ok(
    sidebarFooter.includes("setLoaded(true)"),
    "a loaded flag must keep the first fetch from flashing unavailable"
  );
  assert.ok(
    sidebarFooter.includes(
      "if (!chatMeter) return <UsageFailed collapsed={collapsed} onRetry={retry} />;"
    ),
    "a missing chat meter must get the same retryable failure"
  );
  assert.ok(
    !sidebarFooter.includes("UsageUnavailable"),
    "the old permanent dead-pill component must be gone"
  );
});

// #8 — mic errors get mic-specific text (VoiceChatButton)
test("P5 #8: the mic is checked before any token or model is touched", () => {
  assert.ok(
    voiceButton.includes("await requestMicStream()"),
    "startSession must request the mic through the standalone check"
  );
  assert.ok(
    voiceButton.indexOf("await requestMicStream()") <
      voiceButton.indexOf("await fetchToken()"),
    "the mic check must come before the first token fetch"
  );
  assert.ok(
    voiceButton.includes(
      '"Microphone access denied — allow the mic and try again."'
    ),
    "a denied mic must say so, not blame the model"
  );
  assert.ok(
    voiceButton.includes(
      '"No microphone found — connect a microphone and try again."'
    ),
    "a missing mic must say so"
  );
  assert.ok(
    voiceButton.includes("await startMic(session, stream)"),
    "the granted stream must be reused for the connect, not re-requested"
  );
  assert.ok(
    voiceButton.includes("releaseMic();"),
    "every early return after the grant must release the mic"
  );
  assert.ok(
    voiceButton.includes(
      "Could not connect with ${first.model}. Trying the fallback voice model…"
    ),
    "the Live model fallback chain must be untouched"
  );
});

// #8 — Listen retries after one failure
test("P5 #8: Listen stays tappable after a failure", () => {
  assert.ok(
    !listenButton.includes('disabled={state === "error"}'),
    "the error-state lock-out must be gone"
  );
  assert.ok(
    listenButton.includes('"Voice unavailable"'),
    "the honest error label itself stays"
  );
  assert.ok(
    listenButton.includes("await startReadAloud(text,"),
    "tapping from the error state must retry the read-aloud"
  );
});

// #8 — template sends with unfilled placeholders are blocked
test("P5 #8: a template with {{...}} still in it cannot send", () => {
  assert.ok(
    chatInput.includes("/\\{\\{[^}]+\\}\\}/.test(message)"),
    "handleSubmit must check for unfilled placeholders"
  );
  assert.ok(
    chatInput.includes('"Fill in the highlighted parts first"'),
    "the block must say what to do"
  );
  assert.ok(
    chatInput.includes("const [templateError, setTemplateError]"),
    "the error must live in composer state"
  );
  assert.ok(
    chatInput.includes("{templateError && ("),
    "the error must render under the composer"
  );
});

// #9 — Compare "Forget key" clears the input
test("P5 #9: Forget key clears the input as well as storage", () => {
  assert.ok(
    comparePanel.includes('saveStoredOpenRouterKey("");'),
    "Forget key must still clear storage"
  );
  assert.ok(
    comparePanel.includes('setKey("");'),
    "Forget key must also clear the controlled input"
  );
  assert.ok(
    !comparePanel.includes(
      'onClick={() => saveStoredOpenRouterKey("")}'
    ),
    "the storage-only handler must be gone"
  );
});

// #9 — Share on mobile + popover inside the viewport
test("P5 #9: Share toolbar renders on mobile, popover stays in view", () => {
  assert.ok(
    chatLayout.includes("z-20 flex h-11 items-center justify-between"),
    "the toolbar must be flex at every viewport"
  );
  assert.ok(
    !chatLayout.includes("px-4 md:flex"),
    "the toolbar must no longer be desktop-only"
  );
  assert.ok(
    shareButton.includes("max-w-[calc(100vw-32px)]"),
    "the popover must be capped to the viewport width"
  );
});

// #9 — research pre-check before the toggle enables
test("P5 #9: Research toggle pre-checks the daily cap", () => {
  assert.ok(
    chatInput.includes("checkResearchUsedToday"),
    "ChatInput must have the pre-check"
  );
  assert.ok(
    chatInput.includes('fetch("/api/research"'),
    "the pre-check must use the existing GET /api/research list"
  );
  assert.ok(
    chatInput.includes("hasResearchRunToday(data.runs ?? [])"),
    "the pre-check must decide from the runs list"
  );
  assert.ok(
    chatInput.includes("Research used today — returns tomorrow"),
    "a spent day must be stated before any question is typed"
  );
  assert.ok(
    chatInput.includes("handleResearchToggle"),
    "the toggle must go through the pre-checking handler"
  );
});

// #9 — caps copy no longer promises a hard 10/day (image lane)
test("P5 #9: image UI no longer advertises a hard '10/day'", () => {
  assert.ok(
    chatInput.includes(
      'title="Generate an image (free community model)"'
    ),
    "the image button tooltip must drop the /day promise"
  );
  assert.ok(
    !chatInput.includes(
      'title="Generate an image (free community model, 10/day)"'
    ),
    "the old tooltip must be gone"
  );
  assert.ok(
    imagePanel.includes('placeholder="Describe an image… (free model)"'),
    "the image prompt placeholder must drop the /day promise"
  );
  assert.ok(
    !imagePanel.includes("(free model, 10/day)"),
    "the old placeholder must be gone"
  );
});
