import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  MAX_CLOUD_MESSAGE_SOURCES,
  isMissingColumnError,
  mapMessageRow,
  mapProfileRow,
  toMessageInsertRow,
  type MessageRow,
} from "./cloud-mapping.ts";

const BASE_ROW: MessageRow = {
  id: "m1",
  conversation_id: "c1",
  role: "assistant",
  content: "Hello",
  created_at: "2026-11-22T00:00:00Z",
};

test("mapMessageRow keeps a legacy row (no new columns) intact", () => {
  assert.deepEqual(mapMessageRow(BASE_ROW), {
    id: "m1",
    role: "assistant",
    content: "Hello",
    createdAt: "2026-11-22T00:00:00Z",
  });
});

test("mapMessageRow maps thinking, sources, attachments, mode", () => {
  assert.deepEqual(
    mapMessageRow({
      ...BASE_ROW,
      thinking: "Let me think…",
      sources: [
        { title: "Example", uri: "https://example.com" },
        { title: "No uri" },
        "not an object",
      ],
      attachments: [
        { name: "notes.pdf", mimeType: "application/pdf" },
        { name: "no-type" },
      ],
      mode: "smart",
    }),
    {
      id: "m1",
      role: "assistant",
      content: "Hello",
      createdAt: "2026-11-22T00:00:00Z",
      thinking: "Let me think…",
      sources: [{ title: "Example", uri: "https://example.com" }],
      attachments: [{ name: "notes.pdf", mimeType: "application/pdf" }],
      mode: "smart",
    }
  );
});

test("mapMessageRow caps sources at 20 and drops non-array sources", () => {
  const many = Array.from({ length: 25 }, (_, i) => ({
    title: `S${i}`,
    uri: `https://example.com/${i}`,
  }));
  const mapped = mapMessageRow({ ...BASE_ROW, sources: many });
  assert.equal(mapped.sources?.length, MAX_CLOUD_MESSAGE_SOURCES);
  assert.equal(mapMessageRow({ ...BASE_ROW, sources: "nope" }).sources, undefined);
  assert.equal(
    mapMessageRow({ ...BASE_ROW, attachments: { name: "x" } }).attachments,
    undefined
  );
});

test("toMessageInsertRow omits absent fields so DB defaults apply", () => {
  assert.deepEqual(
    toMessageInsertRow(
      { id: "m1", role: "user", content: "hi", createdAt: "2026-11-22T00:00:00Z" },
      "c1",
      "u1"
    ),
    {
      id: "m1",
      conversation_id: "c1",
      user_id: "u1",
      role: "user",
      content: "hi",
      created_at: "2026-11-22T00:00:00Z",
    }
  );
  const withExtras = toMessageInsertRow(
    {
      id: "m2",
      role: "assistant",
      content: "hi",
      createdAt: "2026-11-22T00:00:00Z",
      thinking: "t",
      sources: [{ title: "E", uri: "https://example.com" }],
      mode: "deep",
    },
    "c1",
    "u1"
  );
  assert.equal(withExtras.thinking, "t");
  assert.equal(withExtras.mode, "deep");
  assert.deepEqual(withExtras.sources, [
    { title: "E", uri: "https://example.com" },
  ]);
});

test("mapProfileRow maps new profile fields and tolerates legacy rows", () => {
  assert.deepEqual(mapProfileRow({ email: "a@b.c", display_name: "A" }), {
    email: "a@b.c",
    displayName: "A",
  });
  assert.deepEqual(
    mapProfileRow({
      email: "a@b.c",
      display_name: "A",
      custom_instructions: "Be concise.",
      default_chat_mode: "deep",
      default_thinking: "fast",
    }),
    {
      email: "a@b.c",
      displayName: "A",
      customInstructions: "Be concise.",
      defaultChatMode: "deep",
      defaultThinking: "fast",
    }
  );
});

test("mapProfileRow maps the stored provider and created_at", () => {
  assert.deepEqual(
    mapProfileRow({
      email: "a@b.c",
      display_name: "A",
      provider: "email",
      created_at: "2026-11-30T08:00:00.000Z",
    }),
    {
      email: "a@b.c",
      displayName: "A",
      provider: "email",
      createdAt: "2026-11-30T08:00:00.000Z",
    }
  );
  // Legacy rows (before the provider migration) have neither field —
  // the profile still maps, with no provider/createdAt keys at all.
  assert.deepEqual(mapProfileRow({ email: "a@b.c", display_name: "A" }), {
    email: "a@b.c",
    displayName: "A",
  });
  // Empty strings are absent values, not a provider.
  assert.deepEqual(
    mapProfileRow({
      email: "a@b.c",
      display_name: "A",
      provider: "",
      created_at: "",
    }),
    {
      email: "a@b.c",
      displayName: "A",
    }
  );
});

test("isMissingColumnError matches PGRST204 and column messages only", () => {
  assert.equal(isMissingColumnError({ code: "PGRST204" }), true);
  assert.equal(
    isMissingColumnError({
      message: 'column "thinking" does not exist',
    }),
    true
  );
  assert.equal(isMissingColumnError({ code: "42501" }), false);
  assert.equal(isMissingColumnError(new Error("network down")), false);
  assert.equal(isMissingColumnError(null), false);
});

test("P4 (0019): toMessageInsertRow/mapMessageRow round-trip comparePrompt + generatedImage", () => {
  const image = {
    url: "https://image.pollinations.ai/prompt/a%20cat",
    sourceUrl: "https://image.pollinations.ai/prompt/a%20cat",
    prompt: "a cat",
  };
  const row = toMessageInsertRow(
    {
      id: "m1",
      role: "assistant",
      content: "Here is your image.",
      createdAt: "2026-12-01T00:00:00Z",
      comparePrompt: "draw a cat",
      generatedImage: image,
    },
    "c1",
    "u1"
  );
  assert.equal(row.compare_prompt, "draw a cat");
  assert.deepEqual(row.generated_image, image);

  const mapped = mapMessageRow({
    ...BASE_ROW,
    compare_prompt: "draw a cat",
    generated_image: image,
  });
  assert.equal(mapped.comparePrompt, "draw a cat");
  assert.deepEqual(mapped.generatedImage, image);
});

test("P4 (0019): insert row stores the canonical image URL, never a blob: URL", () => {
  const row = toMessageInsertRow(
    {
      id: "m1",
      role: "assistant",
      content: "Here is your image.",
      createdAt: "2026-12-01T00:00:00Z",
      generatedImage: {
        url: "blob:https://anvix-ai.vercel.app/abc",
        sourceUrl: "https://image.pollinations.ai/prompt/a%20cat",
        prompt: "a cat",
      },
    },
    "c1",
    "u1"
  );
  assert.deepEqual(row.generated_image, {
    url: "https://image.pollinations.ai/prompt/a%20cat",
    sourceUrl: "https://image.pollinations.ai/prompt/a%20cat",
    prompt: "a cat",
  });
});

test("P4 (0019): new fields are omitted when undefined; malformed generated_image is dropped on read", () => {
  const row = toMessageInsertRow(
    {
      id: "m1",
      role: "assistant",
      content: "Hello",
      createdAt: "2026-12-01T00:00:00Z",
    },
    "c1",
    "u1"
  );
  assert.equal("compare_prompt" in row, false);
  assert.equal("generated_image" in row, false);

  // A legacy row (before 0019) maps with neither key at all.
  const mapped = mapMessageRow(BASE_ROW);
  assert.equal("comparePrompt" in mapped, false);
  assert.equal("generatedImage" in mapped, false);

  // A malformed jsonb value (missing sourceUrl) is dropped, not kept.
  assert.equal(
    mapMessageRow({
      ...BASE_ROW,
      generated_image: { url: "https://example.com/x.png", prompt: "x" },
    }).generatedImage,
    undefined
  );
});

test("P4 (0019): replaceMessages legacy retry strips the new fields on a missing-column error", () => {
  // cloud.ts is not importable under node --test (extensionless
  // "./client" import + "@/..." alias), so — P3 precedent in
  // lib/supabase/cloud.test.ts — pin the retry shape in source: the
  // legacy insert must list ONLY the six base columns, so a deploy
  // before the live 0019 apply still lands the sync instead of
  // failing the whole write.
  const cloud = readFileSync(
    new URL("./cloud.ts", import.meta.url),
    "utf8"
  );
  const start = cloud.indexOf("export async function replaceMessages");
  assert.ok(start !== -1, "replaceMessages must exist");
  const body = cloud.slice(start, cloud.indexOf("export async function", start + 1));
  assert.ok(
    body.includes("if (insertError && isMissingColumnError(insertError))"),
    "the retry must trigger on missing-column errors"
  );
  assert.ok(
    cloud.includes("mode, compare_prompt, generated_image, pinned, follow_ups, created_at"),
    "the full select must include the 0019 + 0020 + 0036 columns"
  );
  // The legacy retry literal: six base columns, no 0019 (and no 0002)
  // columns — scoped to the retry's insert call. (Scoped to end at
  // `if (legacyError)`: the slice used to run to the end of
  // replaceMessages, but probeMessageColumns now sits after it and
  // legitimately selects the new columns.)
  const retryAt = body.indexOf("legacyError");
  assert.ok(retryAt !== -1, "the legacy retry must exist");
  const retry = body.slice(retryAt, body.indexOf("if (legacyError)"));
  assert.ok(
    retry.includes("created_at: message.createdAt,"),
    "legacy retry must still carry created_at"
  );
  assert.equal(
    retry.includes("compare_prompt"),
    false,
    "legacy retry must not send compare_prompt"
  );
  assert.equal(
    retry.includes("generated_image"),
    false,
    "legacy retry must not send generated_image"
  );
});

test("Wave 1 (0020): toMessageInsertRow/mapMessageRow round-trip pinned", () => {
  const row = toMessageInsertRow(
    {
      id: "m1",
      role: "user",
      content: "keep this",
      createdAt: "2026-12-01T00:00:00Z",
      pinned: true,
    },
    "c1",
    "u1"
  );
  assert.equal(row.pinned, true);

  assert.equal(mapMessageRow({ ...BASE_ROW, pinned: true }).pinned, true);
  // false / null / absent all mean unpinned — only true survives.
  assert.equal("pinned" in mapMessageRow({ ...BASE_ROW, pinned: false }), false);
  assert.equal("pinned" in mapMessageRow({ ...BASE_ROW, pinned: null }), false);
  assert.equal("pinned" in mapMessageRow({ ...BASE_ROW }), false);
});

test("Wave 1 (0020): pinned is omitted from the insert row when undefined", () => {
  const row = toMessageInsertRow(
    {
      id: "m1",
      role: "user",
      content: "plain",
      createdAt: "2026-12-01T00:00:00Z",
    },
    "c1",
    "u1"
  );
  assert.equal("pinned" in row, false);
});

test("Wave 1 (0020): full select gains pinned; legacy retry never sends it", () => {
  const cloud = readFileSync(new URL("./cloud.ts", import.meta.url), "utf8");
  assert.ok(
    cloud.includes(
      "mode, compare_prompt, generated_image, pinned, follow_ups, created_at"
    ),
    "the full select must include the 0020 and 0036 columns"
  );
  const start = cloud.indexOf("export async function replaceMessages");
  const body = cloud.slice(start, cloud.indexOf("export async function", start + 1));
  const retryAt = body.indexOf("legacyError");
  assert.ok(retryAt !== -1, "the legacy retry must exist");
  // Scoped to the legacy insert literal (ends at `if (legacyError)`):
  // the slice used to run to the end of replaceMessages, but
  // probeMessageColumns now sits after it and legitimately selects
  // the new columns.
  const retry = body.slice(retryAt, body.indexOf("if (legacyError)"));
  assert.equal(
    retry.includes("pinned"),
    false,
    "legacy retry must not send pinned"
  );
});

test("I3 (0036): toMessageInsertRow/mapMessageRow round-trip followUps", () => {
  const chips = ["What should I try next?", "Tell me more about this"];
  const row = toMessageInsertRow(
    {
      id: "m1",
      role: "assistant",
      content: "Here is the answer.",
      createdAt: "2026-12-09T00:00:00Z",
      followUps: chips,
    },
    "c1",
    "u1"
  );
  assert.deepEqual(row.follow_ups, chips);

  assert.deepEqual(mapMessageRow({ ...BASE_ROW, follow_ups: chips }).followUps, chips);
});

test("I3 (0036): followUps is omitted from the insert row when undefined — a re-sync must not wipe stored chips", () => {
  const row = toMessageInsertRow(
    {
      id: "m1",
      role: "assistant",
      content: "Here is the answer.",
      createdAt: "2026-12-09T00:00:00Z",
    },
    "c1",
    "u1"
  );
  assert.equal("follow_ups" in row, false);
  // A pre-migration row (no column) reads as "not requested yet".
  assert.equal("followUps" in mapMessageRow({ ...BASE_ROW }), false);
});

test("I3 (0036): followUps read is validated — max 3 x 3-80 chars, trimmed; garbage or [] reads as absent", () => {
  const long = "x".repeat(81);
  assert.deepEqual(
    mapMessageRow({
      ...BASE_ROW,
      follow_ups: ["  What next?  ", 42, "no", long, "Second chip?", "Third chip?", "Fourth chip?"],
    }).followUps,
    ["What next?", "Second chip?", "Third chip?"]
  );
  // Nothing valid left, or an empty stored array, means "not
  // requested" — the button stays, never garbage chips.
  assert.equal("followUps" in mapMessageRow({ ...BASE_ROW, follow_ups: [] }), false);
  assert.equal(
    "followUps" in mapMessageRow({ ...BASE_ROW, follow_ups: [42, "no", long] }),
    false
  );
  assert.equal(
    "followUps" in mapMessageRow({ ...BASE_ROW, follow_ups: "not an array" }),
    false
  );
});

test("I3 (0036): an empty followUps array is never written — an empty model result leaves the button for retry", () => {
  const row = toMessageInsertRow(
    {
      id: "m1",
      role: "assistant",
      content: "Here is the answer.",
      createdAt: "2026-12-09T00:00:00Z",
      followUps: [],
    },
    "c1",
    "u1"
  );
  assert.equal("follow_ups" in row, false);
});

test("I3 (0036): a regenerated answer (new id, no followUps) carries no stored chips", () => {
  // Regenerate truncates the old answer away and the fresh answer
  // gets a new message id; chips describe the OLD answer's text,
  // so — unlike pinned — they must not be carried over. At the
  // mapper level: a message object without followUps writes no
  // follow_ups key, and the stale-delete in replaceMessages drops
  // the old row (with its chips) from the cloud.
  const row = toMessageInsertRow(
    {
      id: "m2-new",
      role: "assistant",
      content: "Here is the regenerated answer.",
      createdAt: "2026-12-09T00:01:00Z",
    },
    "c1",
    "u1"
  );
  assert.equal("follow_ups" in row, false);
});

test("I3 (0036): full select gains follow_ups; legacy retry never sends it", () => {
  const cloud = readFileSync(new URL("./cloud.ts", import.meta.url), "utf8");
  assert.ok(
    cloud.includes("pinned, follow_ups, created_at"),
    "the full select must include the 0036 column"
  );
  const start = cloud.indexOf("export async function replaceMessages");
  const body = cloud.slice(start, cloud.indexOf("export async function", start + 1));
  const retryAt = body.indexOf("legacyError");
  assert.ok(retryAt !== -1, "the legacy retry must exist");
  const retry = body.slice(retryAt, body.indexOf("if (legacyError)"));
  assert.equal(
    retry.includes("follow_ups"),
    false,
    "legacy retry must not send follow_ups"
  );
});
