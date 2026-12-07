import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// A-P2-14: the tasks/run claim wrote `null` to `next_run_at` when
// `nextRunForCron` failed — and a null next run never satisfies the
// due query, so the task was parked forever with no error recorded.
// On failure the claim must be skipped (next_run_at untouched, so
// the task is due again next minute) and the failure logged.
//
// Route modules are not importable under
// `node --experimental-strip-types` (extensionless imports plus the
// `@/...` alias), so — like the P1-13 webhook test — this pins the
// claim shape in source; the live check is a task whose cron cannot
// compute a next run staying due instead of vanishing.
function read(rel: string): string {
  return readFileSync(new URL(rel, import.meta.url), "utf8");
}

test("A-P2-14: tasks/run never writes null to next_run_at at claim time", () => {
  const route = read("./tasks/run/route.ts");
  assert.ok(
    !route.includes("claimedNext"),
    "the null-fallback claimedNext variable must be gone"
  );
  assert.ok(
    !route.includes("next_run_at: null") &&
      !route.includes("next_run_at: claimedNext"),
    "no claim update may write null to next_run_at"
  );
  const claimAt = route.indexOf("nextRunForCron(task.cron, now, task.timezone)");
  assert.ok(claimAt !== -1, "the claim must still compute the next run");
  const claimBlock = route.slice(claimAt, claimAt + 900);
  assert.ok(
    claimBlock.includes("if (next.ok)"),
    "the claim update must run only when the next run computed"
  );
  assert.ok(
    claimBlock.includes("next_run_at: next.nextRunAt"),
    "a successful claim must still advance next_run_at"
  );
  assert.ok(
    claimBlock.includes("console.error(") &&
      claimBlock.includes("leaving next_run_at untouched"),
    "a failed computation must be logged and leave next_run_at untouched"
  );
});
