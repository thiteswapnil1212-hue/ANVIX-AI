import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// P1-13: the Telegram webhook must fail CLOSED when
// TELEGRAM_WEBHOOK_SECRET is unset — an unconfigured secret used to
// mean "no check runs", so any forged POST could reach /unlink and
// /start <code> linking.
//
// No jsdom in this suite, so — like the P0b/P3/P5/P6 tests — these pin
// the mechanism in source; the live check verifies the behaviour
// (POST with no secret configured -> 401, wrong header -> 401,
// matching header -> 200).
const route = readFileSync(new URL("./route.ts", import.meta.url), "utf8");

test("P1-13: webhook fails closed when TELEGRAM_WEBHOOK_SECRET is unset", () => {
  // The unconfigured-secret branch must exist and reject.
  assert.ok(
    route.includes("if (!secret)"),
    "the route must branch on a missing secret instead of skipping the check"
  );
  const unconfigured = route.indexOf("if (!secret)");
  const unconfiguredBlock = route.slice(unconfigured, unconfigured + 300);
  assert.ok(
    unconfiguredBlock.includes('status: 401'),
    "an unconfigured secret must return 401, not 200/503"
  );
  // The old fail-open shape must be gone.
  assert.ok(
    !route.includes("if (secret) {"),
    "the old `if (secret)` wrapper left the endpoint fail-open when unset"
  );
  // The 401 must happen before any update is parsed or processed.
  assert.ok(
    unconfigured < route.indexOf("await request.json()"),
    "the unconfigured-secret 401 must run before the update body is read"
  );
  assert.ok(
    route.indexOf('text.trim() === "/unlink"') > unconfigured,
    "the /unlink handler must sit after the fail-closed gate"
  );
  assert.ok(
    route.indexOf('serviceSupabase.rpc("link_telegram_account"') > unconfigured,
    "the /start <code> linking RPC must sit after the fail-closed gate"
  );
});

test("B-P1-3: webhook /unlink calls the RPC through the service role, not anon", () => {
  // Migration 0028 revoked the unlink RPC's anon/authenticated
  // grants, so the anon client can no longer call it — the
  // secret-checked webhook is the only remaining RPC caller.
  // The /unlink branch must use the service-role client, and no
  // anon-client unlink call may remain.
  assert.ok(
    route.includes('serviceSupabase.rpc("unlink_telegram_account"'),
    "the /unlink branch must call the RPC through serviceSupabase"
  );
  assert.ok(
    !route.includes('client.rpc("unlink_telegram_account"'),
    "no anon-client unlink RPC call may remain"
  );
  const unlink = route.indexOf('text.trim() === "/unlink"');
  assert.ok(unlink > -1, "the /unlink branch must exist");
  assert.ok(
    route.indexOf('serviceSupabase.rpc("unlink_telegram_account"') > unlink,
    "the service-role unlink call must sit inside the /unlink branch"
  );
  // The link RPC is service-role-only too since migration 0032
  // (B-P2-4, F8): the anon grant made it an unauthenticated
  // success oracle, and the code consume is now atomic.
  assert.ok(
    route.includes('serviceSupabase.rpc("link_telegram_account"'),
    "the /start <code> linking RPC must call through serviceSupabase"
  );
  assert.ok(
    !route.includes('client.rpc("link_telegram_account"'),
    "no anon-client link RPC call may remain"
  );
  assert.ok(
    !route.includes("getAnonClient"),
    "the anon-client helper must be gone — nothing in this route may build an anon client"
  );
});

test("B-P2-4: webhook /start <code> links through the service role, not anon", () => {
  // Migration 0032 revoked the link RPC's anon/authenticated
  // grants, so the anon client can no longer call it — the
  // secret-checked webhook is the only remaining RPC caller, and
  // the code consume is a single atomic UPDATE ... RETURNING.
  assert.ok(
    route.includes('serviceSupabase.rpc("link_telegram_account"'),
    "the /start <code> branch must call the RPC through serviceSupabase"
  );
  assert.ok(
    !route.includes('client.rpc("link_telegram_account"'),
    "no anon-client link RPC call may remain"
  );
  const start = route.indexOf('parseTelegramStartCode(text)');
  assert.ok(start > -1, "the /start <code> branch must exist");
  assert.ok(
    route.indexOf('serviceSupabase.rpc("link_telegram_account"') > start,
    "the service-role link call must sit inside the /start <code> branch"
  );
  // A missing service client must still answer 200 with an
  // in-chat "could not link" message (Telegram retries non-2xx).
  const linkCall = route.indexOf(
    'serviceSupabase.rpc("link_telegram_account"'
  );
  const guard = route.slice(0, linkCall);
  assert.ok(
    guard.includes("if (!serviceSupabase)"),
    "the link branch must guard on a missing service client before calling the RPC"
  );
});

test("P1-13: webhook rejects a mismatched secret token and passes a match", () => {
  assert.ok(
    route.includes('request.headers.get("x-telegram-bot-api-secret-token")'),
    "the route must read the Telegram secret-token header"
  );
  // Audit 2026-12-31 L1: constant-time compare, not !==.
  assert.ok(
    route.includes("timingSafeEqual(headerBuf, secretBuf)"),
    "the secret comparison must be constant-time"
  );
  assert.ok(!route.includes("header !== secret"));
  const mismatch = route.indexOf("if (!secretMatches)");
  assert.ok(mismatch > -1, "a header/secret mismatch must be rejected");
  const mismatchBlock = route.slice(mismatch, mismatch + 200);
  assert.ok(
    mismatchBlock.includes("status: 401"),
    "a mismatched secret token must return 401"
  );
  // The mismatch gate must also run before the update is processed.
  assert.ok(
    mismatch < route.indexOf("await request.json()"),
    "the mismatch 401 must run before the update body is read"
  );
  // Only a matching header reaches processing: both gates sit above
  // the body parse, and nothing between them returns 200.
  const gateRegion = route.slice(
    route.indexOf("const secret = process.env.TELEGRAM_WEBHOOK_SECRET;"),
    route.indexOf("await request.json()")
  );
  assert.ok(
    !gateRegion.includes("NextResponse.json({ ok: true })"),
    "no request may reach processing without passing both secret gates"
  );
});
