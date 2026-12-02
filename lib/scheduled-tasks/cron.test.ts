import test from "node:test";
import assert from "node:assert/strict";

import {
  isSupportedTaskTimezone,
  nextRunAfter,
  nextRunForCron,
  validateCron,
} from "./cron.ts";

test("validateCron accepts a plain daily schedule", () => {
  const result = validateCron("0 9 * * *");
  assert.equal(result.ok, true);
});

test("validateCron rejects the wrong field count and bad values", () => {
  assert.equal(validateCron("0 9 * *").ok, false);
  assert.equal(validateCron("0 9 * * * *").ok, false);
  assert.equal(validateCron("60 9 * * *").ok, false);
  assert.equal(validateCron("0 24 * * *").ok, false);
  assert.equal(validateCron("0 9 0 * *").ok, false);
  assert.equal(validateCron("0 9 * 13 *").ok, false);
  assert.equal(validateCron("0 9 * * 8").ok, false);
  assert.equal(validateCron("").ok, false);
  assert.equal(validateCron("0 9 * * x").ok, false);
  assert.equal(validateCron("*/0 9 * * *").ok, false);
});

test("validateCron accepts lists, ranges and steps", () => {
  assert.equal(validateCron("0,30 9-17 * * 1-5").ok, true);
  assert.equal(validateCron("*/15 * * * *").ok, true);
  assert.equal(validateCron("0 9-17/2 * * *").ok, true);
  assert.equal(validateCron("0 9 * * 0").ok, true);
  assert.equal(validateCron("0 9 * * 7").ok, true);
});

test("nextRunAfter finds the next daily run in UTC", () => {
  const parsed = validateCron("0 9 * * *");
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  // 2026-12-01 08:00 UTC -> next run 09:00 the same day.
  assert.equal(
    nextRunAfter(parsed.parsed, new Date("2026-12-01T08:00:00Z"), "UTC"),
    "2026-12-01T09:00:00.000Z"
  );
  // Exactly at a run time -> the NEXT day (strictly after).
  assert.equal(
    nextRunAfter(parsed.parsed, new Date("2026-12-01T09:00:00Z"), "UTC"),
    "2026-12-02T09:00:00.000Z"
  );
});

test("nextRunAfter respects Asia/Kolkata (09:00 IST = 03:30 UTC)", () => {
  const parsed = validateCron("0 9 * * *");
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  assert.equal(
    nextRunAfter(
      parsed.parsed,
      new Date("2026-12-01T02:00:00Z"),
      "Asia/Kolkata"
    ),
    "2026-12-01T03:30:00.000Z"
  );
});

test("nextRunAfter handles weekday-only schedules", () => {
  const parsed = validateCron("0 9 * * 1-5");
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  // 2026-12-05 is a Saturday; next run is Monday 2026-12-07 09:00 UTC.
  assert.equal(
    nextRunAfter(parsed.parsed, new Date("2026-12-05T10:00:00Z"), "UTC"),
    "2026-12-07T09:00:00.000Z"
  );
});

test("nextRunAfter handles step schedules", () => {
  const parsed = validateCron("*/30 * * * *");
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  assert.equal(
    nextRunAfter(parsed.parsed, new Date("2026-12-01T08:05:00Z"), "UTC"),
    "2026-12-01T08:30:00.000Z"
  );
});

test("nextRunForCron rejects unsupported timezones", () => {
  const result = nextRunForCron("0 9 * * *", new Date(), "America/New_York");
  assert.equal(result.ok, false);
  assert.equal(isSupportedTaskTimezone("America/New_York"), false);
  assert.equal(isSupportedTaskTimezone("Asia/Kolkata"), true);
  assert.equal(isSupportedTaskTimezone("UTC"), true);
});

test("nextRunForCron returns the next run for a valid schedule", () => {
  const result = nextRunForCron(
    "0 9 * * *",
    new Date("2026-12-01T08:00:00Z"),
    "Asia/Kolkata"
  );
  assert.equal(result.ok, true);
  if (result.ok) {
    // 08:00 UTC is 13:30 IST, so the next 09:00 IST run is the next day.
    assert.equal(result.nextRunAt, "2026-12-02T03:30:00.000Z");
  }
});
