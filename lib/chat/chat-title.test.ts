import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  buildImageChatTitle,
  dedupeRepeatedPrompt,
  generateChatTitle,
} from "./chat-title.ts";

// Q3 Images (QA 2026-12-04): an image chat's sidebar row read the
// prompt twice — "a simple image of a red bicycle a simple image of
// a red bicycle" — because the title setter and the preview both
// carried the full prompt. The title must contain the prompt once.

test("generateChatTitle is unchanged: empty, short, and truncated", () => {
  assert.equal(generateChatTitle(""), "New chat");
  assert.equal(generateChatTitle("   "), "New chat");
  assert.equal(
    generateChatTitle("a simple image of a red bicycle"),
    "a simple image of a red bicycle"
  );
  assert.equal(
    generateChatTitle("a  very   long   prompt that keeps going on"),
    "a very long prompt that keeps..."
  );
  assert.equal(generateChatTitle("  hello   world  "), "hello world");
});

test("generateChatTitle never cuts mid-word (A4 item 13)", () => {
  // The old cut left "go" from "going" — a mid-word fragment that
  // became a fake topic word ("sem amd") in the dynamic chips.
  assert.equal(
    generateChatTitle("semester exam amd admission process steps"),
    "semester exam amd admission..."
  );
  assert.equal(
    generateChatTitle("what is photosynthesis in simple words"),
    "what is photosynthesis in simple..."
  );
  // A single word longer than 32 chars has no boundary — hard cut.
  assert.equal(
    generateChatTitle("supercalifragilisticexpialidociousness"),
    "supercalifragilisticexpialidocio..."
  );
});

test("dedupeRepeatedPrompt collapses a prompt written twice", () => {
  assert.equal(
    dedupeRepeatedPrompt(
      "a simple image of a red bicycle a simple image of a red bicycle"
    ),
    "a simple image of a red bicycle"
  );
  // Different spacing between the copies still collapses.
  assert.equal(
    dedupeRepeatedPrompt("a  red  bicycle   a red bicycle"),
    "a red bicycle"
  );
  assert.equal(dedupeRepeatedPrompt("test test"), "test");
});

test("dedupeRepeatedPrompt leaves anything else alone", () => {
  assert.equal(
    dedupeRepeatedPrompt("a simple image of a red bicycle"),
    "a simple image of a red bicycle"
  );
  assert.equal(dedupeRepeatedPrompt(""), "");
  // Odd word count cannot be two identical halves.
  assert.equal(dedupeRepeatedPrompt("one two three"), "one two three");
  // Two different halves are not a repetition.
  assert.equal(
    dedupeRepeatedPrompt("a red bicycle a blue bicycle"),
    "a red bicycle a blue bicycle"
  );
  assert.equal(dedupeRepeatedPrompt("hello hello world"), "hello hello world");
});

test("buildImageChatTitle holds the prompt once, never twice", () => {
  assert.equal(
    buildImageChatTitle(
      "a simple image of a red bicycle a simple image of a red bicycle"
    ),
    "a simple image of a red bicycle"
  );
  assert.equal(
    buildImageChatTitle("a simple image of a red bicycle"),
    "a simple image of a red bicycle"
  );
  // Still truncated like every other chat title — at a word
  // boundary now (A4 item 13), never mid-word.
  assert.equal(
    buildImageChatTitle(
      "a very long image prompt that keeps going on and on and on"
    ),
    "a very long image prompt that..."
  );
});

// ChatLayout is not importable under `node --experimental-strip-types`
// (extensionless `./...` imports plus the `@/...` alias), so — like
// app/api/route-auth.test.ts — the wiring is pinned in source.

function chatLayout(): string {
  return readFileSync(
    new URL("../../components/chat/ChatLayout.tsx", import.meta.url),
    "utf8"
  );
}

test("Q3 Images: only the image path builds its title de-duplicated", () => {
  const source = chatLayout();
  // Image creation (handleGenerateImage) uses the deduped builder.
  assert.ok(
    source.includes("title: buildImageChatTitle(trimmedPrompt),"),
    "image chats must title via buildImageChatTitle"
  );
  // Research, send, and re-title keep the plain builder — non-image
  // chat titles are unchanged.
  assert.ok(
    source.includes("title: generateChatTitle(prompt),"),
    "research chats must keep generateChatTitle"
  );
  assert.ok(
    source.includes("title: generateChatTitle(trimmedPrompt),"),
    "sent chats must keep generateChatTitle"
  );
  assert.ok(
    source.includes("? generateChatTitle(trimmedPrompt)"),
    "the re-title path must keep generateChatTitle"
  );
});

test("Q3 Images: the image preview carries the outcome, not the prompt", () => {
  const source = chatLayout();
  assert.ok(
    source.includes('"Image generated"'),
    "a generated image must preview as 'Image generated', not the prompt"
  );
  // The failure preview is the honest error text, like
  // commitStreaming previews the assistant reply for text chats.
  assert.ok(
    source.includes("updateAssistantMessage({ content: message }, message.slice(0, 120))"),
    "a failed image must preview its error message"
  );
});
