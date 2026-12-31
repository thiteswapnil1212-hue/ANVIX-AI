import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { build, type Plugin } from "esbuild";

/**
 * Route-handler behaviour tests (2026-12-31 audit H1/M2).
 *
 * Route modules are not importable under plain
 * `node --experimental-strip-types` (extensionless imports + the
 * `@/` alias), which is why the older route tests pin source text.
 * Here esbuild (already a devDependency) bundles the REAL handler
 * code with only its I/O dependencies stubbed, and the tests invoke
 * the exported handlers with real `Request` objects and assert on
 * the real `Response`. Auth-gate tests keep the real
 * `lib/supabase/server-auth.ts` / `server-user.ts` in the bundle:
 * with no Bearer token (and no Supabase env) they must fail closed.
 *
 * Covered: auth gate 401 (account DELETE, MCP connections GET/POST),
 * MCP connections never returns a token, account deletion
 * fail-closed ordering (bad confirmation, storage list error,
 * deleteUser failure — none may report success or reach deleteUser
 * early). Not covered: live Supabase/RLS, real GitHub MCP calls,
 * component/UI behaviour (no jsdom yet) — see README "Testing
 * honesty".
 */

const ROOT = new URL("..", import.meta.url).pathname;

interface MockState {
  caller: { userId: string; client: unknown } | null;
  authed: { userId: string; client: unknown } | Response;
  service: unknown;
  connState: {
    tableAvailable: boolean;
    enabled: boolean;
    hasPat: boolean;
    patLast4: string | null;
  };
  recent: { calls: unknown[]; tableAvailable: boolean };
  oauthToken: string | null;
  discovery: { success: boolean; tools: unknown[] };
  access: { token: string | null; source: string | null };
  saveResult: { ok: boolean; reason?: string };
  calls: string[];
}

const mocks: MockState = {
  caller: null,
  authed: new Response(JSON.stringify({ error: "unauthorized" }), {
    status: 401,
  }),
  service: null,
  connState: {
    tableAvailable: true,
    enabled: true,
    hasPat: true,
    patLast4: "wxyz",
  },
  recent: { calls: [], tableAvailable: true },
  oauthToken: null,
  discovery: { success: true, tools: [{ name: "a" }, { name: "b" }] },
  access: { token: null, source: null },
  saveResult: { ok: true },
  calls: [],
};
(globalThis as Record<string, unknown>).__anvixMocks = mocks;

const STUBS: Record<string, string> = {
  // next/server is not ESM-resolvable outside Next; handlers only
  // use NextResponse.json, which this reproduces faithfully.
  "next/server": `export class NextResponse extends Response {
      static json(body, init = {}) {
        return new NextResponse(JSON.stringify(body), {
          ...init,
          headers: { "content-type": "application/json", ...(init.headers ?? {}) },
        });
      }
    }`,
  "@/lib/rate-limit": `export async function enforceRateLimit(){return null;}`,
  "@/lib/supabase/server": `export const serviceSupabase = globalThis.__anvixMocks.service;`,
  "@/lib/supabase/server-user.ts": `export async function getAuthedCaller(){return globalThis.__anvixMocks.caller;}`,
  "@/lib/supabase/server-auth": `export async function requireAuthedServerContext(){return globalThis.__anvixMocks.authed;}
    export async function getAuthedServerContext(){const a=globalThis.__anvixMocks.authed;return a instanceof Response?null:a;}`,
  "@/lib/github/server": `export function getGitHubTokenFromRequest(){return globalThis.__anvixMocks.oauthToken;}`,
  "@/lib/mcp/client": `export async function listRemoteMcpTools(){return globalThis.__anvixMocks.discovery;}`,
  "@/lib/mcp/connections": `
    export async function getMcpConnectionState(){return globalThis.__anvixMocks.connState;}
    export async function listRecentMcpToolCalls(){return globalThis.__anvixMocks.recent;}
    export async function resolveMcpAccess(){return globalThis.__anvixMocks.access;}
    export async function saveMcpPat(){globalThis.__anvixMocks.calls.push("saveMcpPat");return globalThis.__anvixMocks.saveResult;}
    export async function setMcpEnabled(){return {ok:true};}
    export async function deleteMcpConnection(){return {ok:true};}`,
};

function stubPlugin(stubbed: string[]): Plugin {
  return {
    name: "anvix-test-stubs",
    setup(b) {
      b.onResolve({ filter: /^next\/server$/ }, () => ({
        path: "next/server",
        namespace: "stub",
      }));
      b.onResolve({ filter: /^@\// }, (args) => {
        if (stubbed.includes(args.path)) {
          return { path: args.path, namespace: "stub" };
        }
        // Real module: resolve the alias to the repo root, adding
        // .ts when the import is extensionless.
        const rel = args.path.slice(2);
        return { path: join(ROOT, rel.endsWith(".ts") ? rel : `${rel}.ts`) };
      });
      b.onLoad({ filter: /.*/, namespace: "stub" }, (args) => ({
        contents: STUBS[args.path],
        loader: "js",
      }));
    },
  };
}

let tmpDir = "";
async function bundleHandler(
  entry: string,
  stubbed: string[],
  name: string
): Promise<Record<string, (req: Request) => Promise<Response>>> {
  const outfile = join(tmpDir, `${name}.mjs`);
  await build({
    entryPoints: [join(ROOT, entry)],
    bundle: true,
    platform: "node",
    format: "esm",
    outfile,
    external: ["@supabase/supabase-js"],
    plugins: [stubPlugin(stubbed)],
    logLevel: "silent",
  });
  return (await import(pathToFileURL(outfile).href)) as Record<
    string,
    (req: Request) => Promise<Response>
  >;
}

type Handler = (req: Request) => Promise<Response>;
let accountRealAuth: { DELETE: Handler };
let accountMocked: { DELETE: Handler };
let accountNoService: { DELETE: Handler };
let connRealAuth: { GET: Handler; POST: Handler };
let connMocked: { GET: Handler; POST: Handler };

before(async () => {
  tmpDir = mkdtempSync(join(ROOT, "tests", ".tmp-route-"));
  // Real auth helpers in-bundle; only rate limit + service client stubbed.
  accountRealAuth = (await bundleHandler(
    "app/api/account/route.ts",
    ["@/lib/rate-limit", "@/lib/supabase/server"],
    "account-real-auth"
  )) as { DELETE: Handler };
  accountMocked = (await bundleHandler(
    "app/api/account/route.ts",
    [
      "@/lib/rate-limit",
      "@/lib/supabase/server",
      "@/lib/supabase/server-user.ts",
    ],
    "account-mocked"
  )) as { DELETE: Handler };
  accountNoService = (await bundleHandler(
    "app/api/account/route.ts",
    ["@/lib/rate-limit", "@/lib/supabase/server-user.ts"],
    "account-no-service"
  )) as { DELETE: Handler };
  connRealAuth = (await bundleHandler(
    "app/api/mcp/connections/route.ts",
    [
      "@/lib/rate-limit",
      "@/lib/github/server",
      "@/lib/mcp/client",
      "@/lib/mcp/connections",
    ],
    "conn-real-auth"
  )) as { GET: Handler; POST: Handler };
  connMocked = (await bundleHandler(
    "app/api/mcp/connections/route.ts",
    [
      "@/lib/rate-limit",
      "@/lib/supabase/server-auth",
      "@/lib/github/server",
      "@/lib/mcp/client",
      "@/lib/mcp/connections",
    ],
    "conn-mocked"
  )) as { GET: Handler; POST: Handler };
});

after(() => {
  if (tmpDir) rmSync(tmpDir, { recursive: true, force: true });
});

function req(path: string, init: RequestInit = {}): Request {
  return new Request(`http://localhost${path}`, init);
}
function jsonReq(path: string, method: string, body: unknown): Request {
  return req(path, {
    method,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

test("auth gate: DELETE /api/account without a session is 401 (real auth helper)", async () => {
  const res = await accountRealAuth.DELETE(
    jsonReq("/api/account", "DELETE", { confirmation: "DELETE" })
  );
  assert.equal(res.status, 401);
});

test("auth gate: GET/POST /api/mcp/connections without a session is 401 (real auth helper)", async () => {
  assert.equal((await connRealAuth.GET(req("/api/mcp/connections"))).status, 401);
  const res = await connRealAuth.POST(
    jsonReq("/api/mcp/connections", "POST", { action: "check" })
  );
  assert.equal(res.status, 401);
});

test("MCP connections status never returns a token", async () => {
  mocks.authed = { userId: "user-1", client: {} };
  mocks.oauthToken = "oauth-secret-token-value";
  const res = await connMocked.GET(req("/api/mcp/connections"));
  assert.equal(res.status, 200);
  const text = await res.text();
  assert.ok(!text.includes("oauth-secret-token-value"), "oauth token leaked");
  const body = JSON.parse(text) as {
    github: { hasPat: boolean; patLast4: string; oauthConnected: boolean };
  };
  assert.equal(body.github.hasPat, true);
  assert.equal(body.github.patLast4, "wxyz");
  assert.equal(body.github.oauthConnected, true);
  assert.ok(!("token" in body.github) && !("pat" in body.github));
});

test("MCP connections save-pat: rejected token is never saved", async () => {
  mocks.authed = { userId: "user-1", client: {} };
  mocks.discovery = { success: false, tools: [] };
  mocks.calls = [];
  const res = await connMocked.POST(
    jsonReq("/api/mcp/connections", "POST", {
      action: "save-pat",
      pat: "github_pat_1234567890abcdef",
    })
  );
  assert.equal(res.status, 400);
  assert.deepEqual(mocks.calls, [], "saveMcpPat must not run");
  const text = await res.text();
  assert.ok(!text.includes("github_pat_1234567890abcdef"), "pat echoed back");
});

function fakeService(opts: {
  usageError?: unknown;
  listError?: unknown;
  deleteError?: unknown;
}) {
  const calls: string[] = [];
  const service = {
    from(table: string) {
      return {
        delete() {
          calls.push(`delete:${table}`);
          return { eq: async () => ({ error: opts.usageError ?? null }) };
        },
        update() {
          calls.push(`update:${table}`);
          return { eq: async () => ({ error: null }) };
        },
      };
    },
    storage: {
      from() {
        return {
          list: async () => ({
            data: opts.listError ? null : [],
            error: opts.listError ?? null,
          }),
          remove: async () => ({ error: null }),
        };
      },
    },
    auth: {
      admin: {
        deleteUser: async () => {
          calls.push("deleteUser");
          return { error: opts.deleteError ?? null };
        },
      },
    },
  };
  return { service, calls };
}

test("account deletion: wrong confirmation deletes nothing", async () => {
  const { service, calls } = fakeService({});
  mocks.caller = { userId: "user-1", client: {} };
  mocks.service = service;
  // Re-bundle so the service stub captures this fake (stub reads at
  // module load for `serviceSupabase`).
  const handler = (await bundleHandler(
    "app/api/account/route.ts",
    ["@/lib/rate-limit", "@/lib/supabase/server", "@/lib/supabase/server-user.ts"],
    "account-wrong-confirm"
  )) as { DELETE: Handler };
  const res = await handler.DELETE(
    jsonReq("/api/account", "DELETE", { confirmation: "delete" })
  );
  assert.equal(res.status, 400);
  assert.deepEqual(calls, []);
});

test("account deletion: storage list error aborts before deleteUser (fail closed)", async () => {
  const { service, calls } = fakeService({ listError: { message: "boom" } });
  mocks.caller = { userId: "user-1", client: {} };
  mocks.service = service;
  const handler = (await bundleHandler(
    "app/api/account/route.ts",
    ["@/lib/rate-limit", "@/lib/supabase/server", "@/lib/supabase/server-user.ts"],
    "account-list-error"
  )) as { DELETE: Handler };
  const res = await handler.DELETE(
    jsonReq("/api/account", "DELETE", { confirmation: "DELETE" })
  );
  assert.equal(res.status, 500);
  assert.ok(!calls.includes("deleteUser"), "deleteUser must not run");
  const body = (await res.json()) as { deleted?: boolean };
  assert.notEqual(body.deleted, true);
});

test("account deletion: deleteUser failure is an honest 500, never deleted:true", async () => {
  const { service, calls } = fakeService({
    deleteError: { message: "nope" },
  });
  mocks.caller = { userId: "user-1", client: {} };
  mocks.service = service;
  const handler = (await bundleHandler(
    "app/api/account/route.ts",
    ["@/lib/rate-limit", "@/lib/supabase/server", "@/lib/supabase/server-user.ts"],
    "account-delete-fails"
  )) as { DELETE: Handler };
  const res = await handler.DELETE(
    jsonReq("/api/account", "DELETE", { confirmation: "DELETE" })
  );
  assert.equal(res.status, 500);
  assert.ok(calls.includes("deleteUser"));
  const body = (await res.json()) as { deleted?: boolean };
  assert.notEqual(body.deleted, true);
});

test("account deletion: happy path deletes in order and reports deleted", async () => {
  const { service, calls } = fakeService({});
  mocks.caller = { userId: "user-1", client: {} };
  mocks.service = service;
  const handler = (await bundleHandler(
    "app/api/account/route.ts",
    ["@/lib/rate-limit", "@/lib/supabase/server", "@/lib/supabase/server-user.ts"],
    "account-happy"
  )) as { DELETE: Handler };
  const res = await handler.DELETE(
    jsonReq("/api/account", "DELETE", { confirmation: "DELETE" })
  );
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { deleted: true });
  assert.deepEqual(calls, [
    "delete:usage_events",
    "update:share_comments",
    "deleteUser",
  ]);
});

test("account deletion: no service client configured fails closed (500)", async () => {
  mocks.caller = { userId: "user-1", client: {} };
  // accountNoService keeps the REAL lib/supabase/server in-bundle;
  // with no SUPABASE_SERVICE_ROLE_KEY in the test env it must be
  // unconfigured and the handler must refuse, not delete.
  if (process.env.SUPABASE_SERVICE_ROLE_KEY) return; // env-dependent
  const res = await accountNoService.DELETE(
    jsonReq("/api/account", "DELETE", { confirmation: "DELETE" })
  );
  assert.equal(res.status, 500);
});

test("account deletion: unauthenticated caller (mocked null) is 401 before body checks", async () => {
  mocks.caller = null;
  const res = await accountMocked.DELETE(
    jsonReq("/api/account", "DELETE", { confirmation: "DELETE" })
  );
  assert.equal(res.status, 401);
});
