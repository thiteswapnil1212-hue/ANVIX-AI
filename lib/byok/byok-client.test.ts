import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// P6 Settings Loading (2026-12-01): the mount effect only resolves
// once fetchByokStatus + fetchUsage both settle, and neither fetcher
// had a timeout — a hung /api/byok or /api/usage left Settings on
// "Loading…" forever. (The "missing catch/finally" hypothesis was
// already disproved: both fetchers swallow errors and return null,
// so the Promise.all cannot reject — only a never-settling fetch
// stalls it.)
//
// client.ts is not importable under node --experimental-strip-types
// ("@/..." alias), so — like lib/supabase/cloud.test.ts — these pin
// the mechanism the live check verifies (Settings renders usage or
// "not available" within seconds of opening).
const client = readFileSync(
  new URL("./client.ts", import.meta.url),
  "utf8"
);

function functionBody(source: string, name: string): string {
  const start = source.indexOf(`export async function ${name}`);
  assert.ok(start !== -1, `${name} must exist`);
  const next = source.indexOf("export async function", start + 1);
  return next === -1 ? source.slice(start) : source.slice(start, next);
}

test("byok: both Settings fetchers abort within 10s", () => {
  assert.ok(
    client.includes("export const BYOK_FETCH_TIMEOUT_MS = 10_000"),
    "the timeout must be a named 10,000 ms constant"
  );
  for (const name of ["fetchByokStatus", "fetchUsage"]) {
    const body = functionBody(client, name);
    assert.ok(
      body.includes("signal: AbortSignal.timeout(BYOK_FETCH_TIMEOUT_MS)"),
      `${name} must pass a 10s abort signal to fetch`
    );
  }
});

test("byok: a hung fetch aborts and returns null, never throws", () => {
  // An aborted fetch rejects with a DOMException — both fetchers
  // catch everything and return null, so the Settings mount effect
  // always settles and the page renders "not available".
  for (const name of ["fetchByokStatus", "fetchUsage"]) {
    const body = functionBody(client, name);
    assert.ok(
      body.includes("} catch {") && body.includes("return null;"),
      `${name} must catch the abort and return null`
    );
  }
});
