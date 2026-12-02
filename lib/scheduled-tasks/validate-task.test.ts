import test from "node:test";
import assert from "node:assert/strict";

import { validateTaskInput } from "./validate-task.ts";

const NOW = new Date("2026-12-01T08:00:00Z");

test("validateTaskInput accepts a full valid body and computes the next run", () => {
  const result = validateTaskInput(
    {
      name: "Morning digest",
      prompt: "Summarise the news",
      cron: "0 9 * * *",
      timezone: "Asia/Kolkata",
      channel: "in_app",
    },
    NOW
  );
  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.input.name, "Morning digest");
    assert.equal(result.input.channel, "in_app");
    // 08:00 UTC is 13:30 IST — next 09:00 IST run is the next day.
    assert.equal(result.input.nextRunAt, "2026-12-02T03:30:00.000Z");
  }
});

test("validateTaskInput defaults the timezone to Asia/Kolkata", () => {
  const result = validateTaskInput(
    { name: "T", prompt: "P", cron: "0 9 * * *", channel: "push" },
    NOW
  );
  assert.equal(result.ok, true);
  if (result.ok) assert.equal(result.input.timezone, "Asia/Kolkata");
});

test("validateTaskInput rejects empty names, long prompts and bad channels", () => {
  assert.equal(
    validateTaskInput(
      { name: " ", prompt: "P", cron: "0 9 * * *", channel: "in_app" },
      NOW
    ).ok,
    false
  );
  assert.equal(
    validateTaskInput(
      {
        name: "T",
        prompt: "x".repeat(2001),
        cron: "0 9 * * *",
        channel: "in_app",
      },
      NOW
    ).ok,
    false
  );
  assert.equal(
    validateTaskInput(
      { name: "T", prompt: "P", cron: "0 9 * * *", channel: "email" },
      NOW
    ).ok,
    false
  );
});

test("validateTaskInput rejects a bad cron and an unsupported timezone", () => {
  const badCron = validateTaskInput(
    { name: "T", prompt: "P", cron: "99 9 * * *", channel: "in_app" },
    NOW
  );
  assert.equal(badCron.ok, false);
  const badTz = validateTaskInput(
    {
      name: "T",
      prompt: "P",
      cron: "0 9 * * *",
      timezone: "America/New_York",
      channel: "in_app",
    },
    NOW
  );
  assert.equal(badTz.ok, false);
});

test("validateTaskInput partial updates validate only the supplied fields", () => {
  const result = validateTaskInput({ is_active: true }, NOW, true);
  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.input.name, undefined);
    assert.equal(result.input.nextRunAt, undefined);
  }
  const badPartial = validateTaskInput({ cron: "nope" }, NOW, true);
  assert.equal(badPartial.ok, false);
});
