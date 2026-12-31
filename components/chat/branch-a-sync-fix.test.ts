import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Branch A — structural sync fix (2026-12-09): the sync could not
// distinguish "not loaded yet / load failed" from "the user deleted
// everything", so an empty local list was treated as an intended
// deletion at two levels — the sign-in load effect resetting the
// list to [] on every new user object (hourly TOKEN_REFRESHED)
// while cloudReady stayed true, and a failed message fetch becoming
// [] and hitting replaceMessages' empty-clear. Three conversations
// vanished in sequence (audit-test-one, photosynthesis, sky-blue).
//
// No jsdom in this suite, so — like the P6/A1/Q1-2 tests — these pin
// the mechanism in source; the live check verifies the behaviour
// (D4: reload, then immediately send into the existing chat — the
// old messages must survive; a token refresh must not wipe the
// sidebar or the open thread).

const chatLayout = readFileSync(
  new URL("./ChatLayout.tsx", import.meta.url),
  "utf8"
);

function loadEffectBody(source: string): string {
  const start = source.indexOf(
    "// On sign-in: load the conversation LIST first"
  );
  assert.ok(start !== -1, "the sign-in load effect must exist");
  const end = source.indexOf(
    "}, [user, toCloudConversation, listLoadRetryTick]);",
    start
  );
  assert.ok(
    end !== -1,
    "the load effect must end with deps [user, toCloudConversation, listLoadRetryTick]"
  );
  return source.slice(start, end);
}

test("Branch A item 1: cloudReady drops before the reset on a signed-in re-run", () => {
  const body = loadEffectBody(chatLayout);
  // The signed-in branch takes cloudReady down first — before any
  // setState — or the debounced flush (900 ms) can fire on the
  // intermediate empty list and delete every known cloud
  // conversation.
  const gateAt = body.indexOf(
    "cloudReadyRef.current = false;\n      // Branch A item 4:"
  );
  assert.ok(
    gateAt !== -1,
    "the signed-in branch must drop cloudReady before the reset"
  );
  const resetAt = body.indexOf("if (!sameUser) {", gateAt);
  assert.ok(resetAt !== -1, "the same-user reset gate must exist");
  assert.ok(
    gateAt < resetAt,
    "cloudReady must drop before the reset runs"
  );
  // The sign-out branch drops it too — both paths must exist.
  const drops =
    body.match(/cloudReadyRef\.current = false;/g) ?? [];
  assert.ok(
    drops.length >= 2,
    "cloudReady must drop in the sign-out branch AND the signed-in branch"
  );
});

test("Branch A item 2: a failed message fetch never writes []", () => {
  const body = loadEffectBody(chatLayout);
  // The load effect must leave a failed active fetch unloaded
  // (undefined), never coerce it to [].
  assert.ok(
    body.includes("activeMessages = fetched ?? undefined;"),
    "a failed active fetch must stay undefined, not become []"
  );
  assert.ok(
    !body.includes(
      "((await fetchConversationMessages(userId, activeId)) ?? [])"
    ),
    "the old ?? [] coercion on the active fetch must be gone"
  );
  // ensureMessagesLoaded: same rule — a failed fetch returns
  // without writing an entry, and a success marks the id loaded.
  const ensureAt = chatLayout.indexOf("const ensureMessagesLoaded");
  assert.ok(ensureAt !== -1, "ensureMessagesLoaded must exist");
  const ensureBody = chatLayout.slice(ensureAt, ensureAt + 2000);
  assert.ok(
    !ensureBody.includes("setMessagesById((prev) => ({ ...prev, [id]: [] }));"),
    "a failed on-demand fetch must not stamp [] into messagesById"
  );
  assert.ok(
    ensureBody.includes("loadedMessageIdsRef.current.add(id);"),
    "a successful on-demand fetch must mark the id loaded"
  );
});

test("Branch A item 3: the flush passes loaded-ness to both sync paths", () => {
  const start = chatLayout.indexOf("const flushCloudSyncOnce = useCallback(");
  assert.ok(start !== -1, "flushCloudSync must exist");
  const body = chatLayout.slice(start, start + 14000);
  assert.ok(
    body.includes(
      "const messagesLoaded = loadedMessageIdsRef.current.has(meta.id);"
    ),
    "the flush must read loaded-ness from the ref set"
  );
  assert.ok(
    body.includes("clearMessages:"),
    "the flush must pass an explicit clear flag, never bare []"
  );
  assert.ok(
    body.includes("messagesLoaded,"),
    "the flush must pass loaded-ness to the sync calls"
  );
});

test("Branch A item 4: a same-user re-run keeps the open thread and preserves unflushed chats", () => {
  const body = loadEffectBody(chatLayout);
  assert.ok(
    body.includes(
      "const sameUser = loadedUserIdRef.current === userId;"
    ),
    "the re-run must distinguish the same user from an account switch"
  );
  assert.ok(
    body.includes("if (!sameUser) {"),
    "the full reset must run only for a different user"
  );
  assert.ok(
    body.includes("const preserved = conversationListRef.current.filter"),
    "unflushed local-only conversations must be preserved across a re-run"
  );
  assert.ok(
    body.includes(
      "mergedList.some((meta) => meta.id === activeConversationId)"
    ),
    "the open thread must survive a same-user re-run when it is still listed"
  );
  assert.ok(
    body.includes("loadedUserIdRef.current = userId;"),
    "the loaded user must be recorded once the list load succeeds"
  );
});

test("Branch A item 5: a failed flush arms one delayed retry", () => {
  assert.ok(
    chatLayout.includes(
      "cloudSyncRetryTimerRef.current = setTimeout(() => {"
    ),
    "a failed flush must arm a delayed retry timer"
  );
  assert.ok(
    chatLayout.includes("retryDelayMs(cloudSyncRetryAttemptRef.current)"),
    "the delayed retry must back off (10 s doubling, 5 min cap)"
  );
  assert.ok(
    chatLayout.includes("if (!cloudReadyRef.current) return;"),
    "the retry must bail when the sync is not ready"
  );
});

test("Branch A: truncate never stamps [] on an unloaded conversation", () => {
  const at = chatLayout.indexOf("const truncateMessages = useCallback(");
  assert.ok(at !== -1, "truncateMessages must exist");
  const body = chatLayout.slice(at, at + 800);
  assert.ok(
    body.includes(
      "if (messagesByIdRef.current[conversationId] === undefined) return;"
    ),
    "truncate must be a no-op for a conversation whose messages were never loaded"
  );
});

test("Branch A: handleSend loads before appending to an unloaded conversation", () => {
  assert.ok(
    chatLayout.includes(
      "await ensureMessagesLoaded(targetConversationId);"
    ),
    "a send into an unloaded conversation must load its messages before appending, or the short batch would stale-delete the real rows"
  );
  const sendAt = chatLayout.indexOf("const handleSend = useCallback(");
  assert.ok(sendAt !== -1, "handleSend must exist");
  const depsAt = chatLayout.indexOf("ensureMessagesLoaded,", sendAt);
  assert.ok(
    depsAt !== -1,
    "handleSend must depend on ensureMessagesLoaded"
  );
});

// ------------------------------------------------------------------
// Reliability (2026-12-10) — the brief's Task 3: TOKEN_REFRESHED
// must not reset conversations, reload must preserve old messages +
// chips, and the flush must be skipped while the load is incomplete.
// Source pins, like the Branch A tests above; the live check (D4:
// reload, then immediately send into the existing chat — the old
// messages must survive) remains the real proof.
// ------------------------------------------------------------------

const cloud = readFileSync(
  new URL("../../lib/supabase/cloud.ts", import.meta.url),
  "utf8"
);

test("Reliability A1: flushCloudSync itself refuses to run before the initial load succeeds", () => {
  const start = chatLayout.indexOf("const flushCloudSyncOnce = useCallback(");
  assert.ok(start !== -1, "flushCloudSync must exist");
  const body = chatLayout.slice(start, start + 1500);
  const gateAt = body.indexOf("if (!cloudReadyRef.current) return;");
  assert.ok(gateAt !== -1, "the flush must gate on cloudReady at its top");
  const userAt = body.indexOf("const userId = user.id;");
  assert.ok(userAt !== -1, "the flush must read the user id");
  assert.ok(
    gateAt < userAt,
    "the gate must run before any sync work, so a future caller cannot flush an empty list into the delete loop"
  );
});

test("Reliability A2: the debounced timer re-checks cloudReady at fire time", () => {
  const start = chatLayout.indexOf("// Debounced cloud sync:");
  assert.ok(start !== -1, "the debounced sync effect must exist");
  const body = chatLayout.slice(start, start + 2500);
  const timerAt = body.indexOf("cloudSyncTimerRef.current = setTimeout(() => {");
  assert.ok(timerAt !== -1, "the debounced timer must exist");
  const callback = body.slice(timerAt, timerAt + 800);
  assert.ok(
    callback.includes("if (!cloudReadyRef.current) return;"),
    "the timer callback must re-check cloudReady at fire time, not just at arm time"
  );
  assert.ok(
    callback.indexOf("if (!cloudReadyRef.current) return;") <
      callback.indexOf("void flushCloudSync("),
    "the re-check must run before the flush fires"
  );
});

test("Reliability (a): a TOKEN_REFRESHED re-run never resets the list to []", () => {
  const body = loadEffectBody(chatLayout);
  // Inside the signed-in async IIFE, the list/messages reset must
  // live ONLY behind the same-user gate — a token refresh delivers
  // a new user object for the SAME user, and wiping the list there
  // is exactly the D1 vanishing mechanism. (The sign-out branch
  // above the IIFE also resets, correctly — the previous user's
  // data must never leak into the next session.)
  const iifeAt = body.indexOf(
    "void (async () => {",
    body.indexOf("let cancelled = false;")
  );
  assert.ok(iifeAt !== -1, "the signed-in load must run in an async IIFE");
  const signedIn = body.slice(iifeAt);
  const resetGateAt = signedIn.indexOf("if (!sameUser) {");
  assert.ok(resetGateAt !== -1, "the same-user reset gate must exist");
  const listResets = [...signedIn.matchAll(/setConversationList\(\[\]\);/g)];
  assert.equal(
    listResets.length,
    1,
    "the signed-in load must reset the list exactly once"
  );
  assert.ok(
    listResets[0].index > resetGateAt,
    "the list reset must sit inside the !sameUser branch, never on a same-user re-run"
  );
  const messagesResets = [...signedIn.matchAll(/setMessagesById\(\{\}\);/g)];
  assert.equal(
    messagesResets.length,
    1,
    "the signed-in load must reset messages exactly once"
  );
  assert.ok(
    messagesResets[0].index > resetGateAt,
    "the messages reset must sit inside the !sameUser branch too"
  );
  assert.ok(
    body.includes("const sameUser = loadedUserIdRef.current === userId;"),
    "the re-run must distinguish the same user from an account switch"
  );
});

test("Reliability B1: a full 100-message page is not a complete set", () => {
  // ensureMessagesLoaded: only a short page marks the id loaded.
  const ensureAt = chatLayout.indexOf("const ensureMessagesLoaded");
  assert.ok(ensureAt !== -1, "ensureMessagesLoaded must exist");
  const ensureBody = chatLayout.slice(ensureAt, ensureAt + 2000);
  const shortPageAt = ensureBody.indexOf(
    "if (isCompleteMessagePage(fetched.length, 100)) {"
  );
  assert.ok(
    shortPageAt !== -1,
    "a full page must not mark the conversation loaded"
  );
  assert.ok(
    ensureBody.indexOf("loadedMessageIdsRef.current.add(id);") > shortPageAt,
    "the loaded mark must sit inside the short-page branch"
  );
  // Load effect: same rule for the active conversation's first page.
  const body = loadEffectBody(chatLayout);
  assert.ok(
    body.includes("if (isCompleteMessagePage(activeMessages.length, 100)) {"),
    "the load effect must not mark a full first page loaded either"
  );
  // Load-earlier: a short/empty page completes the set.
  const earlierAt = chatLayout.indexOf("const handleLoadEarlierMessages");
  assert.ok(earlierAt !== -1, "handleLoadEarlierMessages must exist");
  const earlierBody = chatLayout.slice(earlierAt, earlierAt + 2500);
  assert.ok(
    earlierBody.includes("if (isCompleteMessagePage(page.length, 100)) {"),
    "a short earlier page must complete the set"
  );
});

test("Reliability C1: a failed list load shows Sync failed and retries", () => {
  const body = loadEffectBody(chatLayout);
  assert.ok(
    body.includes("setListLoadFailed(true);"),
    "a failed list load must raise the persistent failure flag"
  );
  assert.ok(
    body.includes("Couldn't load your chats from the cloud — retrying…"),
    "a failed list load must show the retrying message"
  );
  assert.ok(
    body.includes("setListLoadRetryTick((tick) => tick + 1);"),
    "a failed list load must arm a retry"
  );
  assert.ok(
    body.includes("retryDelayMs(listLoadRetryAttemptRef.current)"),
    "the list-load retry must back off (10 s doubling, 5 min cap)"
  );
  // The footer must stay on "Sync failed" while the flag is up —
  // the banner auto-dismisses after 10 s, so the footer cannot
  // derive from the banner text alone.
  assert.ok(
    chatLayout.includes("syncError || syncFailed || listLoadFailed"),
    "the footer must include the load-failure flag"
  );
  // And a successful load clears it.
  assert.ok(
    body.includes("setListLoadFailed(false);"),
    "a successful list load must clear the failure flag"
  );
});

test("Reliability (b): reload preserves messages + chips — the flush verifies follow_ups before marking synced", () => {
  const start = chatLayout.indexOf("const flushCloudSyncOnce = useCallback(");
  assert.ok(start !== -1, "flushCloudSync must exist");
  const body = chatLayout.slice(start, start + 14000);
  const verifyAt = body.indexOf("await verifyFollowUpsPersisted(");
  assert.ok(
    verifyAt !== -1,
    "the flush must verify follow_ups after a successful sync"
  );
  const snapshotAt = body.indexOf(
    "syncedSnapshotsRef.current.set(meta.id, serialized);"
  );
  assert.ok(snapshotAt !== -1, "the snapshot mark must exist");
  assert.ok(
    verifyAt < snapshotAt,
    "the verify must run BEFORE the snapshot is marked synced, or a missing chip would be baked in"
  );
  assert.ok(
    body.includes("if (!chipsOk) {"),
    "a failed verify must not mark the conversation synced"
  );
  // The verify itself: read back, retry once, log the outcome.
  const helperAt = chatLayout.indexOf("const verifyFollowUpsPersisted");
  assert.ok(helperAt !== -1, "verifyFollowUpsPersisted must exist");
  const helper = chatLayout.slice(helperAt, helperAt + 5000);
  assert.ok(
    helper.includes("await fetchMessagesByIds("),
    "the verify must read the chipped messages back by id (audit S1)"
  );
  assert.ok(
    helper.includes("await syncConversation("),
    "a failed verify must retry the sync once"
  );
  assert.ok(
    helper.includes("[ANVIX SYNC] follow-ups verified"),
    "the save path must log the verify outcome (message id, chips count, save result)"
  );
  assert.ok(
    helper.includes("[ANVIX SYNC] follow-ups still missing after retry"),
    "a failed verify must log the failure"
  );
  // The column must be in the sync's select, or the read-back could
  // never see the chips.
  assert.ok(
    cloud.includes("follow_ups"),
    "MESSAGE_COLUMNS must include follow_ups"
  );
});

test("Reliability (c): the flush is skipped when the load has not succeeded", () => {
  // A1 gate (top of flushCloudSync) + A2 fire-time re-check +
  // pagehide flush gate: three independent places, all must hold.
  const flushAt = chatLayout.indexOf("const flushCloudSyncOnce = useCallback(");
  const flushBody = chatLayout.slice(flushAt, flushAt + 1500);
  assert.ok(
    flushBody.includes("if (!cloudReadyRef.current) return;"),
    "flushCloudSync must refuse to run while the load is incomplete"
  );
  assert.ok(
    chatLayout.includes("if (!cloudReadyRef.current) return;\n      // A2 item 30:"),
    "the pagehide/visibility flush must also gate on cloudReady"
  );
});
