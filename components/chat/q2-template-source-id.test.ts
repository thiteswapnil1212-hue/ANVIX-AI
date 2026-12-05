import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Q2-6: "Save as template" reverted after reload (Q0 §3b) — the
// marker set was session-only and the row carried no link back to
// its message. Migration 0023 adds source_message_id; this wires
// it through: save writes it, load seeds the marker set from it,
// delete clears it. The SQL itself is pinned by
// 0023_user_prompt_templates_source_message.test.ts.
//
// No jsdom in this suite, so — like the other chat tests — these
// pin the wiring in source; the live check verifies the behaviour
// (save → reload → the message still reads "Saved ✓"; delete the
// template → the marker clears) after the 0023 live apply.

const userTemplates = readFileSync(
  new URL("../../lib/supabase/user-templates.ts", import.meta.url),
  "utf8"
);
const chatLayout = readFileSync(
  new URL("./ChatLayout.tsx", import.meta.url),
  "utf8"
);

test("Q2-6: the template type carries the source message id", () => {
  assert.ok(
    userTemplates.includes("sourceMessageId?: string | null;"),
    "UserTemplate must carry sourceMessageId"
  );
  assert.ok(
    userTemplates.includes("source_message_id?: string | null;"),
    "the row type must carry source_message_id"
  );
  assert.ok(
    userTemplates.includes(
      "sourceMessageId: row.source_message_id ?? null,"
    ),
    "the mapper must restore the source id"
  );
});

test("Q2-6: fetch selects source_message_id and retries without it pre-0023", () => {
  assert.ok(
    userTemplates.includes(
      '"id, title, prompt, category, source_message_id, created_at"'
    ),
    "fetch must select the new column"
  );
  assert.ok(
    userTemplates.includes("isMissingColumnError(error)"),
    "fetch/save must detect a missing-column error"
  );
  const fetchAt = userTemplates.indexOf("export async function fetchUserTemplates");
  const fetchBody = userTemplates.slice(fetchAt, fetchAt + 1500);
  assert.ok(
    fetchBody.includes("runQuery(TEMPLATE_COLUMNS_LEGACY)"),
    "fetch must retry without the column when it does not exist yet"
  );
});

test("Q2-6: save writes the source message id and retries without it pre-0023", () => {
  assert.ok(
    userTemplates.includes(
      "export async function saveUserTemplate(\n  userId: string,\n  prompt: string,\n  sourceMessageId?: string"
    ),
    "save must take the source message id"
  );
  assert.ok(
    userTemplates.includes("source_message_id: sourceMessageId"),
    "save must write the source id into the row"
  );
  const saveAt = userTemplates.indexOf("export async function saveUserTemplate");
  const saveBody = userTemplates.slice(saveAt, saveAt + 2000);
  assert.ok(
    saveBody.includes("runInsert(false)"),
    "save must retry without the column when it does not exist yet"
  );
});

test("Q2-6: load seeds the Saved markers from the fetched templates", () => {
  const loadAt = chatLayout.indexOf(
    "// User templates load (Wave 2): once per sign-in"
  );
  assert.ok(loadAt !== -1, "the templates load effect must exist");
  const body = chatLayout.slice(loadAt, loadAt + 1200);
  assert.ok(
    body.includes("setSavedTemplateMessageIds("),
    "the load effect must seed the marker set"
  );
  assert.ok(
    body.includes("template.sourceMessageId"),
    "the seed must come from the templates' source ids"
  );
});

test("Q2-6: save passes the message id and delete clears its marker", () => {
  assert.ok(
    chatLayout.includes(
      "saveUserTemplate(user.id, message.content, messageId)"
    ),
    "the save handler must pass the message id through"
  );
  const deleteAt = chatLayout.indexOf("const handleDeleteUserTemplate");
  assert.ok(deleteAt !== -1, "the delete handler must exist");
  const body = chatLayout.slice(deleteAt, deleteAt + 1200);
  assert.ok(
    body.includes("deleted?.sourceMessageId"),
    "delete must look up the deleted template's source id"
  );
  assert.ok(
    body.includes("next.delete(sourceMessageId);"),
    "delete must remove that id from the marker set"
  );
});
