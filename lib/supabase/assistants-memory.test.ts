import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Memories Settings fix (2026-12-03): the Settings page showed
// "Could not load memories" with no way to tell loading from failure,
// and fetchMemories had no timeout, no abort and no try/catch — a
// throw or hang in it (or in fetchCustomInstructions, same Promise.all)
// killed setMemories forever.
//
// No jsdom/bundler in this suite, and assistants-memory.ts is not
// importable under node --experimental-strip-types (extensionless
// "./client" import + "@/" alias), so — like the P3 tests in
// cloud.test.ts — these tests pin the mechanism the live check
// verifies, so a later edit cannot silently break it. The live check
// (signed-in Settings shows "No memories yet", no PostgREST error in
// console) remains the real proof.
//
// Slicing helper: assert inside one function body, not the whole file.
function functionBody(source: string, name: string): string {
  const start = source.indexOf(`export async function ${name}`);
  assert.ok(start !== -1, `${name} must exist`);
  const next = source.indexOf("export async function", start + 1);
  return next === -1 ? source.slice(start) : source.slice(start, next);
}

const memorySource = readFileSync(
  new URL("./assistants-memory.ts", import.meta.url),
  "utf8"
);
const settingsPage = readFileSync(
  new URL("../../app/settings/page.tsx", import.meta.url),
  "utf8"
);
const assistantsPage = readFileSync(
  new URL("../../app/assistants/page.tsx", import.meta.url),
  "utf8"
);

test("memories fix: reads are bounded by a 10 s timeout", () => {
  assert.ok(
    memorySource.includes("const FETCH_TIMEOUT_MS = 10_000;"),
    "timeout bound must be 10 s"
  );
  assert.ok(
    memorySource.includes("setTimeout(() => controller.abort()"),
    "timeout must abort the signal"
  );
  for (const name of [
    "fetchMemories",
    "fetchCustomInstructions",
    "fetchAssistants",
    "fetchPublicAssistantByShareToken",
  ]) {
    const body = functionBody(memorySource, name);
    assert.ok(
      body.includes(".abortSignal(signal)"),
      `${name} must pass the timeout signal to the query`
    );
    assert.ok(
      body.includes("timeoutSignal()"),
      `${name} must take its signal from the shared timeout helper`
    );
  }
});

test("memories fix: a throw or abort returns null, never rejects", () => {
  for (const name of [
    "fetchMemories",
    "fetchCustomInstructions",
    "fetchAssistants",
    "fetchPublicAssistantByShareToken",
  ]) {
    const body = functionBody(memorySource, name);
    assert.ok(
      body.includes("} catch (caught) {"),
      `${name} must catch its own throw (a throw used to reject the shared Promise.all and kill setMemories)`
    );
    assert.ok(
      body.includes("return null;"),
      `${name} must resolve to null on failure, never reject`
    );
  }
});

test("memories fix: load warnings carry the PostgREST error code", () => {
  const memoriesBody = functionBody(memorySource, "fetchMemories");
  assert.ok(
    memoriesBody.includes('console.warn("Unable to load memories.", error?.code, error)'),
    "fetchMemories warn must include error.code so the next diagnosis sees the PostgREST code"
  );
  const instructionsBody = functionBody(
    memorySource,
    "fetchCustomInstructions"
  );
  assert.ok(
    instructionsBody.includes("error.code"),
    "fetchCustomInstructions warn must include error.code"
  );
});

test("memories fix: Settings splits loading from failure", () => {
  assert.ok(
    settingsPage.includes(
      "const [memoriesLoading, setMemoriesLoading] = useState(true);"
    ),
    "Settings must track loading separately from the null failure state"
  );
  assert.ok(
    settingsPage.includes("Loading memories…"),
    "Settings must render a loading line while the fetch is in flight"
  );
  // The loading branch must render BEFORE the null branch: otherwise
  // the error text still shows while loading.
  const loadingBranch = settingsPage.indexOf("{memoriesLoading ? (");
  // The null check is a ternary continuation (") : memories === null"),
  // not a fresh "{" branch, after the loading branch was added.
  const nullBranch = settingsPage.indexOf("memories === null ? (");
  assert.ok(loadingBranch !== -1, "loading branch must exist");
  assert.ok(nullBranch !== -1, "null branch must exist");
  assert.ok(
    loadingBranch < nullBranch,
    "loading branch must come before the null/error branch"
  );
  // The load settles exactly once per load path (effect finally +
  // reload finally).
  const settles = settingsPage.split("setMemoriesLoading(false)").length - 1;
  assert.ok(
    settles >= 2,
    `load must clear the loading state on settle (found ${settles})`
  );
  assert.ok(
    settingsPage.includes("setMemoriesLoading(true)"),
    "load paths must set loading before fetching"
  );
});

test("P2-17: saveCustomInstructions / memory edit/delete prove a row was matched", () => {
  // A bare .update()/.delete() returns no error when zero rows match,
  // so each write must select the matched row back and fail when
  // nothing came back — otherwise the UI reports success on a row
  // that does not exist.
  for (const name of ["updateMemory", "deleteMemory", "saveCustomInstructions"]) {
    const body = functionBody(memorySource, name);
    assert.ok(
      body.includes('.select("id")'),
      `${name} must select the matched row back`
    );
    assert.ok(
      body.includes(".maybeSingle()"),
      `${name} must use maybeSingle so zero rows is data=null, not an error`
    );
    assert.ok(
      body.includes("if (!data)"),
      `${name} must fail when no row matched`
    );
  }
  assert.ok(
    functionBody(memorySource, "saveCustomInstructions").includes(
      "no profile row matched"
    ),
    "saveCustomInstructions must say the profile row did not match"
  );
  assert.ok(
    functionBody(memorySource, "updateMemory").includes(
      "no memory row matched"
    ),
    "updateMemory must say the memory row did not match"
  );
  assert.ok(
    functionBody(memorySource, "deleteMemory").includes(
      "no memory row matched"
    ),
    "deleteMemory must say the memory row did not match"
  );
});

// A6 items 39 + 40 — dismissal by stable id, and un-dismiss.
// Same source-pinning style as above: assistants-memory.ts is not
// importable under node --test (extensionless "./client" import +
// "@/" alias), so these pin the mechanism the live check verifies:
// a renamed-then-deleted assistant stays dismissed, and a
// dismissal can be undone from /assistants.

test("A6 item 39: dismissal records the stable assistant id, with a name-only retry pre-apply", () => {
  const body = functionBody(memorySource, "dismissGeneratedAssistant");
  assert.ok(
    body.includes("assistantId?: string | null"),
    "dismissGeneratedAssistant must accept the stable assistant id"
  );
  assert.ok(
    body.includes("assistant_id: assistantId"),
    "the upsert must record the assistant id"
  );
  assert.ok(
    body.includes("isMissingColumnError(error)"),
    "a missing assistant_id column (pre-0027 apply) must retry name-only, the origin retry pattern"
  );
  assert.ok(
    body.includes('.upsert({ user_id: userId, name: key }, { onConflict: "user_id,name" })'),
    "the retry must upsert name-only on the same (user_id, name) key"
  );
});

test("A6 item 40: the dismissed list reads the id and hides expired dismissals", () => {
  const body = functionBody(
    memorySource,
    "fetchDismissedGeneratedAssistants"
  );
  assert.ok(
    body.includes('"user_id, name, dismissed_at, assistant_id"'),
    "the list must select the assistant id with the name"
  );
  assert.ok(
    body.includes("isMissingColumnError(error)"),
    "the list must retry without the id column pre-0027 apply"
  );
  assert.ok(
    body.includes("isDismissedAssistantExpired"),
    "the list must hide expired (90-day) dismissals"
  );
  assert.ok(
    body.includes(".abortSignal(signal)"),
    "the list must pass the timeout signal to the query"
  );
  assert.ok(
    body.includes("} catch (caught) {"),
    "the list must catch its own throw and return null, never reject"
  );
});

test("A6 item 40: un-dismiss clears by stable id first, then by name, and proves a row matched", () => {
  const body = functionBody(memorySource, "undismissGeneratedAssistant");
  assert.ok(
    body.includes('.eq("assistant_id", dismissal.assistantId)'),
    "un-dismiss must delete by the stable id first — one assistant can hold several dismissal rows (pre-rename + delete-time names)"
  );
  assert.ok(
    body.includes('.eq("name", key)'),
    "un-dismiss must fall back to the name for pre-0027 rows, which have no id"
  );
  assert.ok(
    body.includes(".maybeSingle()"),
    "the name fallback must use maybeSingle so zero rows is data=null, not an error"
  );
  assert.ok(
    body.includes("no dismissal row matched"),
    "un-dismiss must fail when no row matched, not report success"
  );
});

test("A6 items 39 + 40: /assistants dismisses by id, blocks the pre-rename name, and offers un-dismiss", () => {
  assert.ok(
    assistantsPage.includes(
      "await dismissGeneratedAssistant(user.id, target.name, target.id);"
    ),
    "delete must dismiss by the stable id as well as the name at delete time"
  );
  assert.ok(
    assistantsPage.includes("previous?.origin === \"generated\""),
    "the rename block must apply to generated assistants only"
  );
  assert.ok(
    assistantsPage.includes(
      "normalizeAssistantName(previous.name) !=="
    ),
    "the rename block must fire only when the normalised name actually changed"
  );
  assert.ok(
    assistantsPage.includes("Dismissed suggestions"),
    "the page must show a dismissed-suggestions section"
  );
  assert.ok(
    assistantsPage.includes("Allow again"),
    "the section must offer an Allow again un-dismiss per row"
  );
  assert.ok(
    assistantsPage.includes("fetchDismissedGeneratedAssistants"),
    "the page must load the dismissed list"
  );
  assert.ok(
    assistantsPage.includes("undismissGeneratedAssistant"),
    "the page must wire Allow again to the un-dismiss call"
  );
});
