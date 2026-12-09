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
  const end = source.indexOf("}, [user]);", start);
  assert.ok(end !== -1, "the load effect must end with deps [user]");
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
  const start = chatLayout.indexOf("const flushCloudSync = useCallback(");
  assert.ok(start !== -1, "flushCloudSync must exist");
  const body = chatLayout.slice(start, start + 8000);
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
    chatLayout.includes("}, 10_000);"),
    "the delayed retry must fire after ~10 s"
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
