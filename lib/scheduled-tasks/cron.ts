/**
 * Scheduled tasks — 5-field cron validation + next-run computation.
 *
 * Pure, no dependencies: no cron library is installed in this repo,
 * and adding one for a single feature would be heavier than the ~120
 * lines here. Standard 5-field cron (minute hour day-of-month month
 * day-of-week), no seconds. Supported per field: `*`, lists (`1,15`),
 * ranges (`9-17`), steps (`*\/15`, `9-17/2`).
 *
 * Timezones (v1, honest limit): only `UTC` and `Asia/Kolkata` are
 * supported. Kolkata has a fixed +05:30 offset (no DST), so the
 * conversion is exact; any other timezone value is rejected rather
 * than silently evaluated in the wrong zone.
 *
 * Day-of-month / day-of-week follow standard cron semantics: when
 * both are restricted, a date matches if EITHER matches; when one is
 * `*`, the other governs.
 */

export const SUPPORTED_TASK_TIMEZONES = ["UTC", "Asia/Kolkata"] as const;

export type SupportedTaskTimezone = (typeof SUPPORTED_TASK_TIMEZONES)[number];

export function isSupportedTaskTimezone(
  value: unknown
): value is SupportedTaskTimezone {
  return (
    typeof value === "string" &&
    (SUPPORTED_TASK_TIMEZONES as readonly string[]).includes(value)
  );
}

const FIELD_RANGES = [
  { min: 0, max: 59 }, // minute
  { min: 0, max: 23 }, // hour
  { min: 1, max: 31 }, // day of month
  { min: 1, max: 12 }, // month
  { min: 0, max: 7 }, // day of week (0 and 7 are both Sunday)
] as const;

export interface ParsedCron {
  fields: ReadonlyArray<ReadonlySet<number>>;
  /** True when the day-of-month field was a bare `*`. */
  domStar: boolean;
  /** True when the day-of-week field was a bare `*`. */
  dowStar: boolean;
}

function parseField(
  raw: string,
  fieldIndex: number
): { values: Set<number>; ok: boolean } {
  const { min, max } = FIELD_RANGES[fieldIndex];
  const values = new Set<number>();
  const parts = raw.split(",");
  if (parts.length === 0) return { values, ok: false };

  for (const part of parts) {
    if (!part) return { values, ok: false };
    const [rangePart, stepPart] = part.split("/");
    if (stepPart !== undefined) {
      if (!/^\d+$/.test(stepPart)) return { values, ok: false };
      const step = Number(stepPart);
      if (step < 1 || step > max - min + 1) return { values, ok: false };
      let start: number = min;
      let end: number = max;
      if (rangePart !== "*") {
        if (!rangePart.includes("-")) return { values, ok: false };
        const [a, b] = rangePart.split("-");
        if (!/^\d+$/.test(a) || !/^\d+$/.test(b)) {
          return { values, ok: false };
        }
        start = Number(a);
        end = Number(b);
        if (start < min || end > max || start > end) {
          return { values, ok: false };
        }
      }
      for (let v = start; v <= end; v += step) values.add(v);
      continue;
    }
    if (rangePart === "*") {
      for (let v = min; v <= max; v++) values.add(v);
      continue;
    }
    if (rangePart.includes("-")) {
      const [a, b] = rangePart.split("-");
      if (!/^\d+$/.test(a) || !/^\d+$/.test(b)) {
        return { values, ok: false };
      }
      const start = Number(a);
      const end = Number(b);
      if (start < min || end > max || start > end) {
        return { values, ok: false };
      }
      for (let v = start; v <= end; v++) values.add(v);
      continue;
    }
    if (!/^\d+$/.test(rangePart)) return { values, ok: false };
    const v = Number(rangePart);
    if (v < min || v > max) return { values, ok: false };
    values.add(v);
  }
  return { values, ok: true };
}

/**
 * Validate a 5-field cron expression. Returns the parsed form, or
 * `{ ok: false, error }` with a human-readable reason (shown in the UI).
 */
export function validateCron(
  expression: unknown
):
  | { ok: true; parsed: ParsedCron }
  | { ok: false; error: string } {
  if (typeof expression !== "string" || !expression.trim()) {
    return { ok: false, error: "Enter a schedule, e.g. 0 9 * * *." };
  }
  const fields = expression.trim().split(/\s+/);
  if (fields.length !== 5) {
    return {
      ok: false,
      error: "A schedule has 5 fields: minute hour day month weekday.",
    };
  }
  const parsedFields: Array<ReadonlySet<number>> = [];
  for (let i = 0; i < 5; i++) {
    const { values, ok } = parseField(fields[i], i);
    if (!ok) {
      return {
        ok: false,
        error: `Field ${i + 1} (${fields[i]}) is not valid here.`,
      };
    }
    parsedFields.push(values);
  }
  return {
    ok: true,
    parsed: {
      fields: parsedFields,
      domStar: fields[2] === "*",
      dowStar: fields[4] === "*",
    },
  };
}

/** Offset in minutes east of UTC for a supported timezone. */
export function timezoneOffsetMinutes(
  timezone: SupportedTaskTimezone
): number {
  return timezone === "Asia/Kolkata" ? 330 : 0;
}

function matches(parsed: ParsedCron, date: Date): boolean {
  const [minutes, hours, doms, months, dows] = parsed.fields;
  if (!minutes.has(date.getUTCMinutes())) return false;
  if (!hours.has(date.getUTCHours())) return false;
  if (!months.has(date.getUTCMonth() + 1)) return false;

  const domMatch = doms.has(date.getUTCDate());
  // 0 and 7 are both Sunday; the parsed set holds both as written.
  const dow = date.getUTCDay();
  const dowMatch = dows.has(dow) || (dow === 0 && dows.has(7));

  if (parsed.domStar && parsed.dowStar) return true;
  if (parsed.domStar) return dowMatch;
  if (parsed.dowStar) return domMatch;
  return domMatch || dowMatch;
}

/**
 * The next run strictly after `from`, as an ISO UTC string, or null
 * when no run occurs within 366 days (e.g. 29 February on a
 * non-leap-year-only pattern — callers treat null as "never runs").
 * `from` is a Date (UTC instant); matching happens in the task's
 * timezone by shifting the scan clock by the fixed offset.
 */
export function nextRunAfter(
  parsed: ParsedCron,
  from: Date,
  timezone: SupportedTaskTimezone
): string | null {
  const offsetMs = timezoneOffsetMinutes(timezone) * 60_000;
  // Scan in task-local time: shift the instant, then read UTC fields
  // of the shifted date as if they were local fields.
  let cursor = new Date(from.getTime() + offsetMs);
  // Start at the next whole minute (strictly after `from`).
  cursor.setUTCSeconds(0, 0);
  cursor = new Date(cursor.getTime() + 60_000);
  const limit = new Date(cursor.getTime() + 366 * 24 * 60 * 60_000);

  while (cursor <= limit) {
    if (matches(parsed, cursor)) {
      return new Date(cursor.getTime() - offsetMs).toISOString();
    }
    cursor = new Date(cursor.getTime() + 60_000);
  }
  return null;
}

/**
 * Validate a cron expression and compute its next run after `from`
 * in one step — the shape the tasks API route uses.
 */
export function nextRunForCron(
  expression: unknown,
  from: Date,
  timezone: unknown
):
  | { ok: true; nextRunAt: string }
  | { ok: false; error: string } {
  if (!isSupportedTaskTimezone(timezone)) {
    return {
      ok: false,
      error: "Timezone must be Asia/Kolkata or UTC for now.",
    };
  }
  const validated = validateCron(expression);
  if (!validated.ok) return validated;
  const next = nextRunAfter(validated.parsed, from, timezone);
  if (!next) {
    return {
      ok: false,
      error: "That schedule never runs in the next year.",
    };
  }
  return { ok: true, nextRunAt: next };
}
