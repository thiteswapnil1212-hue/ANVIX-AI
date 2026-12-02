/**
 * Live reasoning-eval harness (reasoning-deep lane, 2026-11-27;
 * per-provider scoreboard + --force-gemini in the reasoning-quality
 * lane, 2026-11-29).
 *
 * Runs the 24-question eval set against a LIVE /api/chat endpoint.
 * The auth wall 401s without a session, so the harness signs in
 * first as a TEST user (never the operator's main account) using
 * env vars — see below. It sends no API key of its own.
 *
 *   node --experimental-strip-types scripts/reasoning-eval.ts [--list] [--base-url URL] [--mode deep] [--only <id>] [--force-gemini] [--web]
 *
 * Flags / env:
 *   --list              Print the questions and exit (no network,
 *                       no sign-in).
 *   --base-url URL      Base URL (default ANVIX_EVAL_BASE_URL or https://anvix-ai.vercel.app).
 *   --mode MODE         Chat mode to test (default ANVIX_EVAL_MODE or "deep").
 *   --only <id>         Run a single question by id.
 *   --force-gemini      Label this run as the Gemini path in the
 *                       scoreboard (see the provider note below).
 *   --web               Send web: true (grounding ON) instead of the
 *                       default web: false. Grounding A/B (R12): run
 *                       the set twice, once per flag, and compare.
 *                       Quota: a full Gemini-path A/B is 48x
 *                       3.8-flash calls — more than two days of free
 *                       quota — so split by --only across days, or
 *                       run the Groq-path A/B first (no Gemini
 *                       quota). Existing evidence points the other
 *                       way (lib/gemini/grounding.ts documents live
 *                       2026-11-22 web:true 0/8 vs web:false 8/8) —
 *                       do not assume grounding helps until the A/B
 *                       says so.
 *   ANVIX_EVAL_EMAIL / ANVIX_EVAL_PASSWORD
 *                       Test-account credentials. REQUIRED — the run
 *                       fails closed (exit 2, no questions asked)
 *                       when any of the four vars is missing or the
 *                       sign-in fails. Create a dedicated test
 *                       account for this; NEVER your main account.
 *   ANVIX_EVAL_SUPABASE_URL / ANVIX_EVAL_SUPABASE_ANON_KEY
 *                       The Supabase project the test account lives
 *                       on (public URL + publishable anon key).
 *
 * PROVIDER — read this before trusting a scoreboard row. This
 * harness sends NO provider switch to the server: there is no
 * client-controlled provider selection in production (that would
 * be a quota-burn vector — anyone could force the 20/day
 * gemini-3.8-flash budget). The provider is determined ENTIRELY by
 * the server's own environment:
 *   - Groq leg (default label "groq"): server started WITH
 *     GROQ_API_KEY — the live site, or a local dev server with the
 *     key in env.
 *   - Gemini path (label "gemini", --force-gemini): server started
 *     WITHOUT a Groq key, or with ANVIX_DISABLE_GROQ=1 (local dev
 *     only — the route's env-gated test seam). If you pass
 *     --force-gemini against a server that still has a Groq key,
 *     the label LIES: the run was Groq-served. The harness prints
 *     this reminder at the start of every --force-gemini run.
 * QUOTA: a full Gemini-path run costs up to 24 x gemini-3.8-flash
 * calls — MORE than the 20/day free quota, so a full Gemini eval
 * cannot run in one day; split it across days (or --only subsets).
 *
 * Each request posts { prompt, mode, web, events: false } — web
 * follows the --web flag (default false) — and reads the plain-text
 * stream to completion (150 s per-question timeout — Deep thinking
 * is slow). Exit code is 0 only when every
 * run question passes, so this doubles as the before/after check for
 * the reasoning-deep lane: baseline Deep was 0/3 on the seed
 * questions because every Deep request errored.
 */
import { scoreAnswer } from "../lib/chat/reasoning-eval.ts";
import { REASONING_EVAL_QUESTIONS } from "../lib/chat/reasoning-eval-questions.ts";

const DEFAULT_BASE_URL = "https://anvix-ai.vercel.app";
const PER_QUESTION_TIMEOUT_MS = 150_000;

function parseArgs(argv: string[]): {
  list: boolean;
  baseUrl: string;
  mode: string;
  only: string | null;
  forceGemini: boolean;
  web: boolean;
} {
  let list = false;
  let baseUrl =
    process.env.ANVIX_EVAL_BASE_URL ?? DEFAULT_BASE_URL;
  let mode = process.env.ANVIX_EVAL_MODE ?? "deep";
  let only: string | null = null;
  let forceGemini = false;
  let web = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--list") list = true;
    else if (arg === "--base-url") baseUrl = argv[++i] ?? baseUrl;
    else if (arg === "--mode") mode = argv[++i] ?? mode;
    else if (arg === "--only") only = argv[++i] ?? null;
    else if (arg === "--force-gemini") forceGemini = true;
    else if (arg === "--web") web = true;
  }

  return { list, baseUrl, mode, only, forceGemini, web };
}

async function signInAsTestUser(): Promise<string | null> {
  const email = process.env.ANVIX_EVAL_EMAIL;
  const password = process.env.ANVIX_EVAL_PASSWORD;
  const supabaseUrl = process.env.ANVIX_EVAL_SUPABASE_URL;
  const anonKey = process.env.ANVIX_EVAL_SUPABASE_ANON_KEY;
  const missing = [
    ["ANVIX_EVAL_EMAIL", email],
    ["ANVIX_EVAL_PASSWORD", password],
    ["ANVIX_EVAL_SUPABASE_URL", supabaseUrl],
    ["ANVIX_EVAL_SUPABASE_ANON_KEY", anonKey],
  ]
    .filter(([, value]) => !value)
    .map(([name]) => name);
  if (missing.length > 0) {
    console.error(
      "Reasoning eval needs a TEST account sign-in (the /api/chat " +
        `wall 401s without one). Missing env: ${missing.join(", ")}. ` +
        "Create a dedicated test account — never your main account — " +
        "and set all four ANVIX_EVAL_* vars."
    );
    return null;
  }

  const response = await fetch(
    `${supabaseUrl}/auth/v1/token?grant_type=password`,
    {
      method: "POST",
      headers: {
        apikey: anonKey as string,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ email, password }),
    }
  ).catch(() => null);
  if (!response || !response.ok) {
    console.error(
      "Test-account sign-in failed — check ANVIX_EVAL_EMAIL / " +
        "ANVIX_EVAL_PASSWORD and that the test account exists. " +
        "The eval will not run without a session."
    );
    return null;
  }
  const data = (await response.json()) as { access_token?: unknown };
  if (typeof data.access_token !== "string" || !data.access_token) {
    console.error("Test-account sign-in returned no access token.");
    return null;
  }
  console.log(`Signed in as test account: ${email}`);
  return data.access_token;
}

async function askOnce(
  baseUrl: string,
  accessToken: string,
  mode: string,
  prompt: string,
  web = false
): Promise<string> {
  const response = await fetch(`${baseUrl}/api/chat`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({ prompt, mode, web, events: false }),
    signal: AbortSignal.timeout(PER_QUESTION_TIMEOUT_MS),
  });
  if (!response.ok) {
    return `[An error occurred while generating the response.] (HTTP ${response.status})`;
  }
  return await response.text();
}

async function main(): Promise<number> {
  const { list, baseUrl, mode, only, forceGemini, web } = parseArgs(
    process.argv.slice(2)
  );
  // The provider label is an OPERATOR claim about the server, not a
  // measured fact: the harness sends no provider switch (see the
  // header comment). --force-gemini only labels the run "gemini";
  // the server must actually be Groq-less for the label to be true.
  const provider = forceGemini ? "gemini" : "groq";

  const questions = only
    ? REASONING_EVAL_QUESTIONS.filter((q) => q.id === only)
    : REASONING_EVAL_QUESTIONS;

  if (only && questions.length === 0) {
    console.error(
      `Unknown question id: ${only}. Known ids: ${REASONING_EVAL_QUESTIONS.map((q) => q.id).join(", ")}`
    );
    return 2;
  }

  if (list) {
    for (const q of questions) {
      console.log(`- ${q.id}: ${q.prompt} (expected: ${q.expected})`);
    }
    return 0;
  }

  // Fail closed: no test-account session, no eval. (The --list path
  // above already returned, so this never blocks a no-network run.)
  const accessToken = await signInAsTestUser();
  if (!accessToken) return 2;

  console.log(
    `Reasoning eval: ${questions.length} question(s), mode=${mode}, base=${baseUrl}, provider=${provider}, web=${web ? "on" : "off"}`
  );
  if (forceGemini) {
    console.log(
      "NOTE: provider=gemini is a LABEL, not a switch — this run only " +
        "measures the Gemini path if the server was started WITHOUT a " +
        "Groq key (or with ANVIX_DISABLE_GROQ=1 locally). Against a " +
        "Groq-keyed server these results are Groq-served."
    );
  }

  let passed = 0;
  for (const question of questions) {
    const startedAt = Date.now();
    let reply: string;
    try {
      reply = await askOnce(baseUrl, accessToken, mode, question.prompt, web);
    } catch (error) {
      reply = `[An error occurred while generating the response.] (${error instanceof Error ? error.message : "request failed"})`;
    }
    const score = scoreAnswer(question, reply);
    const seconds = ((Date.now() - startedAt) / 1000).toFixed(1);
    if (score.pass) passed += 1;
    console.log(
      `${score.pass ? "PASS" : "FAIL"} ${question.id} (${seconds}s) — ${score.detail}`
    );
  }

  console.log(
    `Score: ${passed}/${questions.length} (mode=${mode}, web=${web ? "on" : "off"})`
  );
  console.log(
    `Scoreboard: provider=${provider} score=${passed}/${questions.length} mode=${mode} web=${web ? "on" : "off"} base=${baseUrl} ` +
      `(provider determined by server env — see header comment)`
  );
  return passed === questions.length ? 0 : 1;
}

process.exitCode = await main();
