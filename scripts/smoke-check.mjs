// ANVIX AI — post-deploy smoke check (reliability 2026-12-10).
//
// Run after EVERY deploy, before calling it live:
//   node scripts/smoke-check.mjs [base-url]
//   (base-url defaults to https://anvix-ai.vercel.app)
//
// What it checks (all without signing in — no credentials live in
// this script, ever):
//   GET /           -> 200
//   GET /auth       -> 200
//   GET /chat       -> 200
//   GET /dashboard  -> 200
//   GET /api/usage  -> 401 (auth wall: the route requires a session)
//
// Exit code 0 when every check passes, 1 otherwise.
//
// What it does NOT check (needs a signed-in browser — see the
// checklist printed at the end): one old conversation surviving a
// reload. That is the D4 live check: reload, then immediately send
// into the existing chat, and confirm the old messages are still
// there. It cannot be scripted without credentials, so it stays a
// manual step — run it by hand after the automated checks pass.

const DEFAULT_BASE_URL = "https://anvix-ai.vercel.app";

const CHECKS = [
  { path: "/", expected: 200 },
  { path: "/auth", expected: 200 },
  { path: "/chat", expected: 200 },
  { path: "/dashboard", expected: 200 },
  { path: "/api/usage", expected: 401 },
];

const MANUAL_CHECKLIST = [
  "Sign in as your own account in the live browser.",
  "Open an existing conversation (not a new chat).",
  "Reload the page, then IMMEDIATELY send one message into that same conversation.",
  "Confirm the OLD messages are still visible above the new exchange.",
  "Confirm the footer reads Synced (not Sync failed) after the reply.",
  "Optional: tap Suggest follow-ups on the last answer, reload, and confirm the chips are still there.",
];

async function check(baseUrl, { path, expected }) {
  const url = `${baseUrl.replace(/\/+$/, "")}${path}`;
  try {
    const response = await fetch(url, { redirect: "manual" });
    const ok = response.status === expected;
    return { path, expected, actual: response.status, ok };
  } catch (error) {
    return { path, expected, actual: `error: ${error.message}`, ok: false };
  }
}

async function main() {
  const baseUrl = process.argv[2] ?? DEFAULT_BASE_URL;
  console.log(`ANVIX smoke check — ${baseUrl}`);
  const results = [];
  for (const item of CHECKS) {
    const result = await check(baseUrl, item);
    results.push(result);
    console.log(
      `${result.ok ? "PASS" : "FAIL"} ${result.path} — expected ${result.expected}, got ${result.actual}`
    );
  }
  const failed = results.filter((result) => !result.ok);
  console.log("");
  console.log("Manual checklist (signed-in browser, cannot be automated):");
  for (const [index, step] of MANUAL_CHECKLIST.entries()) {
    console.log(`  ${index + 1}. ${step}`);
  }
  if (failed.length > 0) {
    console.log("");
    console.log(`SMOKE CHECK FAILED: ${failed.length} of ${results.length} checks failed.`);
    process.exit(1);
  }
  console.log("");
  console.log("SMOKE CHECK PASSED — automated checks green; run the manual checklist next.");
}

await main();
