import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

/**
 * Integration lane 1 (audit 2026-12-31) wiring pins: cross-lane
 * requests that live in app/components. Behaviour tests for the
 * allowance helper itself are in _lib/daily-allowance.test.ts;
 * these pin that each route actually calls it / passes the bound
 * user id / dual-paths the 0040 RPCs, so a future refactor cannot
 * silently unwire them.
 */

function read(rel: string): string {
  return readFileSync(new URL(`../../${rel}`, import.meta.url), "utf8");
}

test("GitHub cookie token is user-bound at chat + MCP call sites", () => {
  assert.ok(
    read("app/api/chat/route.ts").includes(
      "getGitHubTokenFromRequest(request, authed.userId)"
    )
  );
  const connections = read("app/api/mcp/connections/route.ts");
  assert.equal(
    connections.split("getGitHubTokenFromRequest(request, authed.userId)")
      .length - 1,
    2,
    "both MCP connections call sites must pass the user id"
  );
  assert.ok(
    !connections.includes("getGitHubTokenFromRequest(request)"),
    "no unbound call site may remain (fail-closed cookie)"
  );
});

test("followups resolves BYOK and binds to the stored message", () => {
  const route = read("app/api/followups/route.ts");
  assert.ok(route.includes("resolveCallerApiKey(request"));
  assert.ok(route.includes("loadStoredTurn(caller, conversationId, messageId)"));
  assert.ok(
    !route.includes("process.env.GEMINI_API_KEY ?? \"\""),
    "must not always burn the shared key"
  );
  const layout = read("components/chat/ChatLayout.tsx");
  assert.ok(layout.includes("messageId: assistantMessageId"));
  assert.ok(layout.includes("useOwnKey: shouldUseOwnKey()"));
});

test("daily allowance enforced in metered routes, BYOK exempt where applicable", () => {
  for (const [rel, scope] of [
    ["app/api/chat/route.ts", "chat"],
    ["app/api/build/route.ts", "build"],
    ["app/api/build/stream/route.ts", "build"],
    ["app/api/agent/route.ts", "agent"],
    ["app/api/agent/stream/route.ts", "agent"],
    ["app/api/generate/route.ts", "generate"],
    ["app/api/mcp/route.ts", "mcp"],
  ] as const) {
    const route = read(rel);
    assert.ok(
      route.includes("enforceDailyAllowance("),
      `${rel} must enforce the daily allowance`
    );
    assert.ok(route.includes(`"${scope}"`), `${rel} scope ${scope}`);
  }
  // BYOK exemption is keyed on the resolved source, not the flag.
  assert.ok(
    read("app/api/chat/route.ts").includes(
      'resolvedKey.source !== "byok"'
    )
  );
  // MCP tool calls inside chat: 50/day counted per call.
  const chat = read("app/api/chat/route.ts");
  assert.ok(chat.includes('checkDailyAllowance('));
  assert.ok(chat.includes('isOverDailyAllowance("mcp", mcpDailyUsed)'));
});

test("0040 dual-path in routes: lib helpers, no route-local fallback", () => {
  // Final wiring: byok/telegram storage switches live in lib
  // (saveOwnByokKey / mintTelegramLinkCode, dual-path there) — the
  // routes must call them and keep no second fallback of their own.
  const byok = read("app/api/byok/route.ts");
  assert.ok(byok.includes("saveOwnByokKey(client, {"));
  assert.ok(!byok.includes("tryRpc"), "no double fallback in byok route");
  assert.ok(!byok.includes('.from("user_api_keys").upsert'));
  const telegram = read(
    "app/api/notifications/telegram/link-code/route.ts"
  );
  assert.ok(telegram.includes("mintTelegramLinkCode(caller.client, {"));
  assert.ok(!telegram.includes("tryRpc"), "no double fallback in telegram route");
  assert.ok(!telegram.includes('.from("telegram_link_codes")'));
  assert.ok(telegram.includes("23505"), "collision retry preserved");
  const revoke = read("app/api/v1/keys/[id]/revoke/route.ts");
  assert.ok(revoke.includes('"revoke_own_api_key"'));
  assert.ok(revoke.includes("rpc.notFound"));
});

test("AuthProvider binds per-user stores; sign-out clears then unbinds", () => {
  const provider = read("components/auth/AuthProvider.tsx");
  assert.ok(
    provider.includes(
      "setAssistantSelectionUserId(session?.user?.id ?? null)"
    )
  );
  assert.ok(
    provider.includes("setCompareKeyUserId(session?.user?.id ?? null)")
  );
  const clearAt = provider.indexOf("clearStoredOpenRouterKey();");
  const unbindAt = provider.indexOf("setCompareKeyUserId(null);");
  assert.ok(clearAt !== -1 && unbindAt > clearAt);
});

test("ChatLayout sync wiring: by-id verify, detailed backoff, tombstones, mutex, cursors", () => {
  const layout = read("components/chat/ChatLayout.tsx");
  assert.ok(layout.includes("fetchMessagesByIds("));
  assert.ok(layout.includes("replaceMessagesDetailed("));
  assert.ok(layout.includes("legacyOnlyBackoff"));
  assert.ok(layout.includes("runExclusiveCloudSync(() =>"));
  assert.ok(layout.includes("recordDeleteTombstone(userId, knownId)"));
  assert.ok(layout.includes("clearDeleteTombstone(userId, knownId)"));
  assert.ok(layout.includes("pendingDeleteIds(userId)"));
  assert.ok(layout.includes("beforeId: oldest?.id"));
  assert.ok(layout.includes("beforeId: oldest.id"));
  assert.ok(layout.includes("isCompleteMessagePage("));
});

test("Settings MCP states: patUnreadable + turn-on affordance", () => {
  const section = read("components/settings/IntegrationsSection.tsx");
  assert.ok(section.includes("patUnreadable: boolean"));
  assert.ok(section.includes("github.patUnreadable ?"));
  assert.ok(
    section.includes("github.hasPat || github.oauthConnected ?"),
    "toggle must show when a credential exists but tools are off"
  );
});
