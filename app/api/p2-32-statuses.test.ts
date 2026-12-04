import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// P2-32: expected/setup failures answered with bare 500s — honest
// messages, wrong status. A failed database write or an exhausted
// retry means the service is unavailable, so these return 503 with
// the same honest message. Auth failures stay 401 and bad input
// stays 400; only the 500s changed.
//
// No jsdom in this suite, so — like the P1-13 webhook test — this
// pins the mechanism in source; the live check verifies the
// behaviour (each failure returns its honest message with a 503).
const disconnect = readFileSync(
  new URL("./integrations/google/disconnect/route.ts", import.meta.url),
  "utf8"
);
const complete = readFileSync(
  new URL("./integrations/google/complete/route.ts", import.meta.url),
  "utf8"
);
const subscribe = readFileSync(
  new URL("./push/subscribe/route.ts", import.meta.url),
  "utf8"
);
const linkCode = readFileSync(
  new URL("./notifications/telegram/link-code/route.ts", import.meta.url),
  "utf8"
);
const sendTest = readFileSync(
  new URL("./notifications/telegram/send-test/route.ts", import.meta.url),
  "utf8"
);
const telegramLib = readFileSync(
  new URL("../../lib/notify/telegram.ts", import.meta.url),
  "utf8"
);

function assertNoBare500(name: string, source: string) {
  assert.ok(
    !source.includes("{ status: 500 }"),
    `${name} must not return a bare 500`
  );
}

test("P2-32: Google disconnect DB failure is 503 with the same message", () => {
  assertNoBare500("disconnect", disconnect);
  assert.ok(
    disconnect.includes('"Could not disconnect Google Calendar."'),
    "the honest message must be unchanged"
  );
  assert.ok(
    disconnect.includes("{ status: 503 }"),
    "the DB failure must be a 503"
  );
  assert.ok(
    disconnect.includes('{ status: 401 }'),
    "the unauthenticated branch must stay 401"
  );
});

test("P2-32: Google complete DB failure is 503 with the same message", () => {
  assertNoBare500("complete", complete);
  assert.ok(
    complete.includes('"Could not save the Google connection."'),
    "the honest message must be unchanged"
  );
  assert.ok(
    complete.includes("{ status: 503 }"),
    "the DB failure must be a 503"
  );
  assert.ok(
    complete.includes('{ status: 400 }'),
    "the no-pending-connection branch must stay 400"
  );
});

test("P2-32: push subscribe DB failure is 503 with the same message", () => {
  assertNoBare500("push/subscribe", subscribe);
  assert.ok(
    subscribe.includes('"Could not save the push subscription."'),
    "the honest message must be unchanged"
  );
  // Missing-table and generic DB failure are both 503 now.
  const count503 = subscribe.split("{ status: 503 }").length - 1;
  assert.ok(count503 >= 2, `expected 2+ 503 returns, found ${count503}`);
  assert.ok(
    subscribe.includes('{ status: 401 }'),
    "the unauthenticated branch must stay 401"
  );
  assert.ok(
    subscribe.includes('{ status: 400 }'),
    "the invalid-subscription branch must stay 400"
  );
});

test("P2-32: Telegram link-code failures are 503 with the same messages", () => {
  assertNoBare500("telegram/link-code", linkCode);
  assert.ok(
    linkCode.includes('"Could not create a link code."'),
    "the honest message must be unchanged"
  );
  assert.ok(
    linkCode.includes('"Could not create a link code — please try again."'),
    "the retry-exhaustion message must be unchanged"
  );
  const count503 = linkCode.split("{ status: 503 }").length - 1;
  assert.ok(count503 >= 3, `expected 3+ 503 returns, found ${count503}`);
});

test("P2-32: Telegram send-test failure is 503 with the same message", () => {
  assertNoBare500("telegram/send-test", sendTest);
  assert.ok(
    sendTest.includes('"Could not send the Telegram test message."'),
    "the honest message must be unchanged"
  );
  assert.ok(
    sendTest.includes("{ status: 503 }"),
    "the send failure must be a 503"
  );
  // The send path also carried a P2-31 leak: Telegram's upstream
  // `description` reached the client via `result.error`.
  assert.ok(
    !telegramLib.includes("body?.description"),
    "Telegram's upstream description must never reach the client"
  );
  assert.ok(
    telegramLib.includes('"Telegram could not send the message."'),
    "the Telegram send failure must be a generic message"
  );
});
