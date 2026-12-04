import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// P2-30 + P2-33: dead-end 503 / setup hints pointed at deleted or
// nonexistent SQL files. The corrected targets live in
// supabase/migrations/ — 0015 (notifications), 0017 (usage meter),
// 0013 (research runs), 0001/0018 (base schema). P2-34: two stale
// comments corrected alongside (live-models verification claim,
// image-client "local mirror" claim).
//
// These tests pin the corrected strings and sweep the whole tree for
// the deleted filenames, so a later edit cannot silently re-point a
// hint at a file that does not exist.
//
// Scope notes (deliberate):
// - Frozen migrations under supabase/migrations/ are history: their
//   headers still name the old files (e.g. 0015 explains that
//   notifications.sql was deleted). They are excluded from the sweep
//   and must never be edited.
// - supabase/README.md keeps ONE legitimate `supabase/schema.sql`
//   mention: the pointer note saying the file runs nothing. The
//   sweep allowlists exactly that line.
// - The deleted names below are built with concatenation so this
//   file itself does not trip the sweep.

const ROOT = join(fileURLToPath(new URL(".", import.meta.url)), "..", "..");
const THIS_FILE = fileURLToPath(import.meta.url);

const DELETED_NOTIFICATIONS = "supabase/notifi" + "cations.sql";
const DELETED_BYOK_USAGE = "supabase/byok-" + "usage.sql";
const DELETED_RESEARCH_RUNS =
  "supabase/migrations/20261122_research_" + "runs.sql";
const DELETED_CHAT_ORG =
  "supabase/migrations/20261122_chat_organi" + "zation.sql";
const POINTER_SCHEMA = "supabase/schema.sql";

const TEXT_EXTS = new Set([
  ".ts",
  ".tsx",
  ".js",
  ".mjs",
  ".json",
  ".md",
  ".sql",
  ".example",
  ".txt",
]);

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    if (entry === "node_modules" || entry === ".git") continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      walk(full, out);
    } else if (
      [...TEXT_EXTS].some((ext) => entry.endsWith(ext)) ||
      entry.startsWith(".env")
    ) {
      out.push(full);
    }
  }
  return out;
}

function occurrences(
  needle: string,
  { excludeFrozen = true }: { excludeFrozen?: boolean } = {}
): Array<{ file: string; line: number; text: string }> {
  const hits: Array<{ file: string; line: number; text: string }> = [];
  for (const file of walk(ROOT)) {
    if (file === THIS_FILE) continue;
    if (excludeFrozen && file.includes(`${join("supabase", "migrations")}`))
      continue;
    const content = readFileSync(file, "utf8");
    content.split("\n").forEach((text, i) => {
      if (text.includes(needle)) hits.push({ file, line: i + 1, text });
    });
  }
  return hits;
}

function read(rel: string): string {
  return readFileSync(join(ROOT, rel), "utf8");
}

test("P2-30/33: no live file points at the deleted notifications.sql", () => {
  const hits = occurrences(DELETED_NOTIFICATIONS);
  assert.deepEqual(
    hits,
    [],
    `deleted ${DELETED_NOTIFICATIONS} still referenced: ${JSON.stringify(hits)}`
  );
  // The corrected target is named in every hint that used to name it.
  for (const rel of [
    "app/api/notifications/telegram/link-code/route.ts",
    "app/api/notifications/telegram/send-test/route.ts",
    "app/api/push/send/route.ts",
    "app/api/push/subscribe/route.ts",
    "app/api/push/unsubscribe/route.ts",
    "lib/notify/auth.ts",
    "docs/notifications.md",
    ".env.example",
  ]) {
    assert.ok(
      read(rel).includes(
        "supabase/migrations/0015_notifications_reconciliation.sql"
      ),
      `${rel} must name the 0015 migration`
    );
  }
});

test("P2-30/33: no live file points at the deleted byok-usage.sql", () => {
  const hits = occurrences(DELETED_BYOK_USAGE);
  assert.deepEqual(
    hits,
    [],
    `deleted ${DELETED_BYOK_USAGE} still referenced: ${JSON.stringify(hits)}`
  );
  assert.ok(
    read("app/settings/page.tsx").includes(
      "supabase/migrations/0017_usage_meter.sql"
    ),
    "settings BYOK hint must name the 0017 migration"
  );
});

test("P2-30/33: no live file points at the deleted research-runs file", () => {
  const hits = occurrences(DELETED_RESEARCH_RUNS);
  assert.deepEqual(
    hits,
    [],
    `deleted ${DELETED_RESEARCH_RUNS} still referenced: ${JSON.stringify(hits)}`
  );
  for (const rel of ["lib/research-server.ts", "lib/research.ts"]) {
    assert.ok(
      read(rel).includes("supabase/migrations/0013_research_runs.sql"),
      `${rel} must name the 0013 migration`
    );
  }
  // The user-facing 503 names the corrected file, not the old one.
  assert.ok(
    read("lib/research-server.ts").includes(
      "Run supabase/migrations/0013_research_runs.sql in Supabase first."
    ),
    "research 503 must name the 0013 migration"
  );
});

test("P2-30/33: no live file points at the deleted chat-organization file", () => {
  // Found by the same tree-wide grep: the date-named migration was
  // renamed to 0012, same dead-end class as the research-runs file.
  const hits = occurrences(DELETED_CHAT_ORG);
  assert.deepEqual(
    hits,
    [],
    `deleted ${DELETED_CHAT_ORG} still referenced: ${JSON.stringify(hits)}`
  );
  assert.ok(
    read("lib/chat-organization.ts").includes(
      "supabase/migrations/0012_chat_organization.sql"
    ),
    "chat-organization comment must name the 0012 migration"
  );
});

test("P2-30/33: schema.sql survives only as the documented pointer note", () => {
  const hits = occurrences(POINTER_SCHEMA);
  assert.deepEqual(
    hits.map((h) => `${h.file}:${h.line}`),
    [`${join(ROOT, "supabase", "README.md")}:41`],
    `supabase/schema.sql must appear only in the supabase/README pointer note, found: ${JSON.stringify(hits)}`
  );
  assert.ok(
    hits[0].text.includes("is a pointer to `0001_base.sql`"),
    "the surviving mention must say the file runs nothing"
  );
  // And no live file instructs anyone to RUN schema.sql.
  const runHits = occurrences("run supabase/schema.sql").filter(
    (h) => !h.text.toLowerCase().includes("pointer")
  );
  assert.deepEqual(
    runHits,
    [],
    `a run-schema.sql instruction survives: ${JSON.stringify(runHits)}`
  );
  // The corrected base targets are named where schema.sql was.
  assert.ok(
    read("lib/api-keys.ts").includes("supabase/migrations/0001_base.sql"),
    "api-keys comment must name 0001 as the verify_api_key home"
  );
  assert.ok(
    read("lib/api-keys.ts").includes(
      "run supabase/migrations/0018_missing_schema_sections.sql first"
    ),
    "api-keys error must name 0018 (the live-apply file for api_keys)"
  );
  for (const rel of [
    "lib/google/connections.ts",
    "lib/memory.ts",
    "lib/supabase/assistants-memory.ts",
  ]) {
    assert.ok(
      read(rel).includes("supabase/migrations/0001_base.sql"),
      `${rel} must name 0001 instead of schema.sql`
    );
  }
  for (const rel of [
    "README.md",
    "docs/google-calendar-setup.md",
    "docs/public-api.md",
    ".env.example",
  ]) {
    assert.ok(
      !read(rel).includes(POINTER_SCHEMA),
      `${rel} must not instruct running schema.sql`
    );
  }
});

test("P2-34: live-models comment no longer claims the ids are unverified", () => {
  const source = read("lib/live/live-models.ts");
  assert.ok(
    !source.includes("Neither model id was verified live"),
    "the stale unverified-ids claim must be gone"
  );
  assert.ok(
    source.includes("verified against Google's provider pages 2026-12-04"),
    "the comment must record the 2026-12-04 verification"
  );
  assert.ok(
    source.includes("Legacy Live API preview"),
    "the comment must record the fallback's legacy status"
  );
});

test("P2-34: image-client comment no longer claims cloud drops images", () => {
  const source = read("lib/image-client.ts");
  assert.ok(
    !source.includes("Cloud sync drops extra message fields"),
    "the stale cloud-drops-fields claim must be gone"
  );
  assert.ok(
    !source.includes("local mirror only"),
    "the stale local-mirror-only claim must be gone"
  );
  assert.ok(
    source.includes("migration 0019"),
    "the comment must credit migration 0019 for the persisted fields"
  );
  assert.ok(
    source.includes("preserves the image fields"),
    "the comment must say the cloud mapper preserves images"
  );
});
