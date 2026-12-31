import test from "node:test";
import assert from "node:assert/strict";

import { parseFollowUps } from "./parse-followups.ts";

test("follow-ups: a valid JSON array of 3 passes through", () => {
  assert.deepEqual(
    parseFollowUps(
      '["What is a closure?", "Show an example", "How do I debug this?"]'
    ),
    ["What is a closure?", "Show an example", "How do I debug this?"]
  );
});

test("follow-ups: prose and code fences around the array are ignored", () => {
  assert.deepEqual(
    parseFollowUps(
      'Here are some follow-ups:\n```json\n["Explain it simply", "Give a real example"]\n```\nHope that helps.'
    ),
    ["Explain it simply", "Give a real example"]
  );
});

test("follow-ups: garbage returns no chips", () => {
  assert.deepEqual(parseFollowUps("no json here at all"), []);
  assert.deepEqual(parseFollowUps(""), []);
  assert.deepEqual(parseFollowUps('{"not": "an array"}'), []);
  assert.deepEqual(parseFollowUps("[1, 2, 3]"), []);
});

test("follow-ups: short, over-long and non-string entries are dropped", () => {
  assert.deepEqual(
    parseFollowUps(
      `["ok", "${"x".repeat(81)}", 42, "A good follow-up question?"]`
    ),
    ["A good follow-up question?"]
  );
});

test("follow-ups: at most 3 are kept", () => {
  assert.deepEqual(
    parseFollowUps('["One?", "Two?", "Three?", "Four?", "Five?"]'),
    ["One?", "Two?", "Three?"]
  );
});


test("follow-ups: brackets in prose do not break the parse; duplicates deduped (M7)", () => {
  assert.deepEqual(
    parseFollowUps('Notes [draft] then ["One?", "one?", "Two?"] and [end]'),
    ["One?", "Two?"]
  );
});
