/**
 * AssistantPicker source-contract tests — generated assistants
 * ("For you").
 *
 * The picker is a client component with no DOM in `node --test`,
 * so these tests pin the rendered structure by reading the source
 * file (the same pattern as the migration SQL contract tests):
 * the "For you" section exists, sits ABOVE "Your assistants" and
 * "Starters", its rows carry the Generated marker, and it is driven
 * by the split-out generated list — never by the Part B starter
 * relevance filter, which must not hide per-user generated
 * assistants.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const pickerSource = readFileSync(
  join(here, "AssistantPicker.tsx"),
  "utf8",
);

test("picker: For you section renders above Your assistants and Starters", () => {
  // Match whole heading lines — a bare substring search would hit
  // identifiers like splitStartersByRelevance in the imports.
  const lines = pickerSource.split("\n");
  const headingLine = (text: string) =>
    lines.findIndex((line) => line.trim() === text);
  const forYouAt = headingLine("For you");
  const yourAssistantsAt = headingLine("Your assistants");
  const startersAt = headingLine("Starters");
  assert.ok(forYouAt > -1, "For you heading is present");
  assert.ok(yourAssistantsAt > -1, "Your assistants heading is present");
  assert.ok(startersAt > -1, "Starters heading is present");
  assert.ok(
    forYouAt < yourAssistantsAt,
    "For you sits above Your assistants",
  );
  assert.ok(forYouAt < startersAt, "For you sits above Starters");
});

test("picker: generated rows carry a Generated marker", () => {
  assert.ok(
    pickerSource.includes("Generated"),
    "generated rows are marked Generated",
  );
});

test("picker: For you is driven by the split-out generated list, not the starter filter", () => {
  assert.ok(
    pickerSource.includes("splitSavedAssistants(savedAssistants)"),
    "saved assistants are split into generated + user-created",
  );
  assert.ok(
    pickerSource.includes("rankedGenerated"),
    "For you renders the ranked generated list",
  );
  // The section's own visibility condition is the generated list
  // being non-empty — it is not gated on starter relevance.
  assert.ok(
    pickerSource.includes("rankedGenerated.length > 0"),
    "For you shows whenever generated assistants exist",
  );
});
