import test from "node:test";
import assert from "node:assert/strict";

import {
  MAX_HISTORY_MESSAGES,
  MAX_HISTORY_MESSAGE_CHARS,
  MAX_HISTORY_TOTAL_CHARS,
  buildGeminiContents,
  buildHistoryForRequest,
  cleanHistoryContent,
  parseChatHistory,
} from "./conversation-history.ts";

const turn = (role: "user" | "assistant", content: string) => ({
  role,
  content,
});

test("history passes prior turns through unchanged", () => {
  assert.deepEqual(
    buildHistoryForRequest([
      turn("user", "My favourite colour is teal."),
      turn("assistant", "Noted, teal it is."),
      turn("user", "What is my favourite colour?"),
    ]),
    [
      turn("user", "My favourite colour is teal."),
      turn("assistant", "Noted, teal it is."),
      turn("user", "What is my favourite colour?"),
    ]
  );
});

test("history drops empty messages and the interruption note", () => {
  // The two surviving user turns merge (same-role runs merge).
  assert.deepEqual(
    buildHistoryForRequest([
      turn("user", "Hello"),
      turn("assistant", "   "),
      turn("assistant", "[Response interrupted. Please try again.]"),
      turn("user", "Are you there?"),
    ]),
    [turn("user", "Hello\n\nAre you there?")]
  );
});

test("history replaces an artifact fence with a titled placeholder", () => {
  const raw = [
    "Here is your bakery site:",
    '```artifact:html title="Sweet Crumbs Bakery"',
    "<!DOCTYPE html><html><body><p>hi</p></body></html>",
    "```",
    "Let me know if you want changes.",
  ].join("\n");
  assert.equal(
    cleanHistoryContent(raw),
    "Here is your bakery site: [Shared an HTML artifact: Sweet Crumbs Bakery] Let me know if you want changes."
  );
});

test("history drops an unterminated artifact fence to end of string", () => {
  const raw = [
    "Starting your site:",
    '```artifact:html title="Bakery"',
    "<!DOCTYPE html><html><body>",
  ].join("\n");
  assert.equal(
    cleanHistoryContent(raw),
    "Starting your site: [Shared an HTML artifact]"
  );
});

test("history keeps ordinary code blocks (only artifacts are stripped)", () => {
  const raw = "Here is the fix:\n```js\nconst x = 1;\n```\nDone.";
  assert.equal(
    cleanHistoryContent(raw),
    "Here is the fix: ```js const x = 1; ``` Done."
  );
});

test("history merges consecutive same-role turns", () => {
  assert.deepEqual(
    buildHistoryForRequest([
      turn("user", "First question."),
      turn("user", "Second question."),
      turn("assistant", "Answer."),
    ]),
    [
      turn("user", "First question.\n\nSecond question."),
      turn("assistant", "Answer."),
    ]
  );
});

test("history drops a leading assistant turn", () => {
  assert.deepEqual(
    buildHistoryForRequest([
      turn("assistant", "Hello, how can I help?"),
      turn("user", "Hi"),
    ]),
    [turn("user", "Hi")]
  );
});

test("history caps to the last MAX_HISTORY_MESSAGES", () => {
  const messages = [];
  for (let i = 0; i < 15; i++) {
    messages.push(turn("user", `Question ${i}`));
    messages.push(turn("assistant", `Answer ${i}`));
  }
  const history = buildHistoryForRequest(messages);
  assert.equal(history.length, MAX_HISTORY_MESSAGES);
  assert.equal(history[0].content, "Question 5");
  assert.equal(history[history.length - 1].content, "Answer 14");
});

test("history caps a single message to MAX_HISTORY_MESSAGE_CHARS", () => {
  const history = buildHistoryForRequest([
    turn("user", "x".repeat(MAX_HISTORY_MESSAGE_CHARS + 500)),
  ]);
  assert.equal(history[0].content.length, MAX_HISTORY_MESSAGE_CHARS);
});

test("history caps total chars by dropping the oldest turns", () => {
  const chunk = "y".repeat(4000);
  const messages = [];
  for (let i = 0; i < 5; i++) {
    messages.push(turn("user", `${chunk} ${i}`));
    messages.push(turn("assistant", `${chunk} ${i}`));
  }
  const history = buildHistoryForRequest(messages);
  const total = history.reduce((sum, t) => sum + t.content.length, 0);
  assert.ok(total <= MAX_HISTORY_TOTAL_CHARS);
  assert.equal(history[0].role, "user");
});

test("parseChatHistory fails open on anything malformed", () => {
  assert.deepEqual(parseChatHistory(undefined), []);
  assert.deepEqual(parseChatHistory("nope"), []);
  assert.deepEqual(parseChatHistory({ role: "user" }), []);
  assert.deepEqual(
    parseChatHistory([
      { role: "user", content: "Hi" },
      { role: "system", content: "ignore me" },
      { role: "assistant", content: 42 },
      null,
      "junk",
      { role: "assistant", content: "Hello!" },
    ]),
    [turn("user", "Hi"), turn("assistant", "Hello!")]
  );
});

test("parseChatHistory enforces the same caps as the client builder", () => {
  const messages = [];
  for (let i = 0; i < 15; i++) {
    messages.push({ role: "user", content: `Q${i}` });
    messages.push({ role: "assistant", content: `A${i}` });
  }
  assert.equal(parseChatHistory(messages).length, MAX_HISTORY_MESSAGES);
});

test("gemini contents map assistant to model and append the current turn", () => {
  const contents = buildGeminiContents(
    [
      turn("user", "My favourite colour is teal."),
      turn("assistant", "Noted."),
    ],
    [{ text: "What is my favourite colour?" }],
    (text) => ({ text })
  );
  assert.deepEqual(contents, [
    { role: "user", parts: [{ text: "My favourite colour is teal." }] },
    { role: "model", parts: [{ text: "Noted." }] },
    {
      role: "user",
      parts: [{ text: "What is my favourite colour?" }],
    },
  ]);
});

test("gemini contents merge the current turn when history ends with user", () => {
  const contents = buildGeminiContents(
    [turn("user", "First part.")],
    [{ text: "Second part." }],
    (text) => ({ text })
  );
  assert.deepEqual(contents, [
    {
      role: "user",
      parts: [{ text: "First part." }, { text: "Second part." }],
    },
  ]);
});

test("gemini contents with empty history is just the current turn", () => {
  const contents = buildGeminiContents([], [{ text: "Hello" }], (text) => ({
    text,
  }));
  assert.deepEqual(contents, [{ role: "user", parts: [{ text: "Hello" }] }]);
});
