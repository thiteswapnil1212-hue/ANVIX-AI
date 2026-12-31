/**
 * RL ranking — contextual bandit core (pure logic: no storage, no
 * network, no model). Live: the bandit term blends into the home
 * slate for the bandit cohort past the data gate (P2/P3).
 *
 * What this is NOT: LLM fine-tuning / RLHF. The app answers with
 * Gemini / Groq API models that cannot be RL fine-tuned. This
 * learns which suggestion to show, never how the model answers.
 * It is a per-user multi-armed bandit blended with the existing
 * context score — not LinUCB, not a training pipeline.
 */

/** One arm = one template id (static slug, or `user:<id>`). */
export type BanditEventKind =
  | "tap"
  | "follow-through"
  | "dismiss"
  | "ignore";

/**
 * Reward per event, as { success, failure } mass added to the arm:
 * tap +1.0 success (the user chose it); follow-through +1.0 extra
 * success (a 2nd user message within 24h — it was actually useful,
 * not a misclick); dismiss +1.0 failure ("not interested");
 * ignore +0.1 failure (shown, not tapped — weak, because the chip
 * lost to 5 others and the user may simply not have needed it).
 */
export const BANDIT_REWARDS: Readonly<
  Record<BanditEventKind, { success: number; failure: number }>
> = {
  tap: { success: 1.0, failure: 0 },
  "follow-through": { success: 1.0, failure: 0 },
  dismiss: { success: 0, failure: 1.0 },
  ignore: { success: 0, failure: 0.1 },
};

/**
 * Bandit memory: evidence decays with τ = 14 days — a tap from 3
 * months ago must not outvote what the user does now. Longer than
 * the ranking recency tau (7 days) because learning needs a longer
 * memory than a recency boost; 7 days of data is too thin to learn
 * from. One named constant, tunable in one place.
 */
export const BANDIT_TAU_MS = 14 * 24 * 60 * 60 * 1000;

/**
 * Learned term caps at the same 0–2 scale as the usage-count term
 * it will replace in P2 — so the learned value can reorder, but
 * can never outvote a total label mismatch the way a raw popularity
 * count could.
 */
export const BANDIT_MAX = 2.0;

/**
 * Data gate: the bandit term stays weight 0 until the user passes
 * these on their OWN data only — fewer than 100 chip impressions
 * or fewer than 10 chip taps means pure rule ranking, exactly
 * today's behaviour. No borrowed data, no exceptions.
 */
export const MIN_BANDIT_IMPRESSIONS = 100;
export const MIN_BANDIT_TAPS = 10;

/** Follow-through window: 2nd user message within 24h of the chip-started chat. */
export const FOLLOW_THROUGH_WINDOW_MS = 24 * 60 * 60 * 1000;

/**
 * Freshness of a chip fill: the composer fill that starts a chat
 * must tag the conversation within 10 minutes — a stale fill (the
 * user wandered to another chat first) must not tag the wrong
 * conversation.
 */
export const CHIP_SOURCE_FRESH_MS = 10 * 60 * 1000;

/** Decay factor for evidence `ageMs` old: 1 when fresh, ~0.37 at τ. */
export function decayFactor(ageMs: number): number {
  return Math.exp(-Math.max(0, ageMs) / BANDIT_TAU_MS);
}

/**
 * A stored decayed sum, decayed forward to `now`. Zero when there
 * is no value or no timestamp (fail closed — a sum without a time
 * cannot be decayed, so it counts as nothing).
 */
export function decayedValue(
  value: number,
  updatedAt: number,
  now: number = Date.now()
): number {
  if (!(value > 0) || !(updatedAt > 0)) return 0;
  return value * decayFactor(now - updatedAt);
}

/**
 * Gamma(shape, 1) sample, Marsaglia–Tsang. The loop is bounded:
 * 1000 straight rejections is practically impossible, and the
 * fallback keeps a degenerate random source from hanging.
 */
function sampleGamma(shape: number, random: () => number): number {
  if (shape < 1) {
    // Gamma(shape) = Gamma(shape + 1) * U^(1/shape).
    const u = Math.max(random(), Number.MIN_VALUE);
    return sampleGamma(shape + 1, random) * Math.pow(u, 1 / shape);
  }
  const d = shape - 1 / 3;
  const c = 1 / Math.sqrt(9 * d);
  for (let attempt = 0; attempt < 1000; attempt++) {
    // Standard normal via Box–Muller.
    const u1 = Math.max(random(), Number.MIN_VALUE);
    const z =
      Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * random());
    const v = Math.pow(1 + c * z, 3);
    if (v <= 0) continue;
    const u = random();
    if (Math.log(u) < 0.5 * z * z + d - d * v + d * Math.log(v)) {
      return d * v;
    }
  }
  return d;
}

/**
 * Beta(α, β) sample in [0, 1] via two Gamma draws. Degenerate
 * parameters (α ≤ 0 or β ≤ 0) return 0.5 — a coin flip, never a
 * crash. `random` is injectable so tests can pin the distribution
 * with a seeded source; production passes Math.random.
 */
export function sampleBeta(
  alpha: number,
  beta: number,
  random: () => number = Math.random
): number {
  if (!(alpha > 0) || !(beta > 0)) return 0.5;
  const x = sampleGamma(alpha, random);
  const y = sampleGamma(beta, random);
  const sum = x + y;
  if (!(sum > 0)) return 0.5;
  return x / sum;
}

/** One arm's learned state: decayed success/failure mass + last update. */
export interface BanditArmState {
  successes: number;
  failures: number;
  /** Epoch ms the decayed sums were last updated. */
  updatedAt: number;
}

/**
 * The learned term for one arm: BANDIT_MAX × θ, where θ ~ Beta(1 +
 * decayed successes, 1 + decayed failures). A new arm (no state)
 * samples from the uniform prior Beta(1, 1) — exactly like today's
 * cold start. Arms with little data have wide Betas and sometimes
 * sample high (exploration, proportional to uncertainty); arms with
 * lots of data sample near their true rate (exploitation). One
 * sample per arm per render, never per comparison, so a render is
 * stable.
 */
export function banditTerm(
  state: BanditArmState | null | undefined,
  now: number = Date.now(),
  random: () => number = Math.random
): number {
  const successes = state
    ? decayedValue(state.successes, state.updatedAt, now)
    : 0;
  const failures = state
    ? decayedValue(state.failures, state.updatedAt, now)
    : 0;
  return BANDIT_MAX * sampleBeta(1 + successes, 1 + failures, random);
}

/**
 * The data gate: the bandit switches on only past BOTH thresholds
 * on the user's own totals (impressions and taps across the home
 * slate). Below either, rule ranking — no exceptions, no borrowed
 * data.
 */
export function banditGateOn(impressions: number, taps: number): boolean {
  return (
    impressions >= MIN_BANDIT_IMPRESSIONS && taps >= MIN_BANDIT_TAPS
  );
}

/**
 * Kill-switch (RL P2): the single constant that reverts every user
 * to pure rule ranking. Flip to `false` and the home slate ranks by
 * the hand-tuned rules again — no logic change, no redeploy of
 * ranking code, and the P1 event recording keeps running underneath
 * so the ledger is still there when the switch flips back. Lives
 * here (not in ChatLayout) so the home slate and the Personalise
 * panel read the same switch and can never disagree about whether
 * learning is on.
 */
export const BANDIT_ENABLED = true;

/**
 * Is the bandit actually ranking for this user right now — the one
 * predicate the home slate and the transparency line both use.
 * All three must hold: the kill-switch on, the user's own data past
 * the gate, and the P3 A/B cohort. Anything else is rule ranking.
 * Empty user id → false (fail closed — an unbound render never
 * joins the bandit cohort).
 */
export function banditRankingOn(
  userId: string,
  impressions: number,
  taps: number
): boolean {
  return (
    BANDIT_ENABLED &&
    banditGateOn(impressions, taps) &&
    banditCohort(userId) === "bandit"
  );
}

/**
 * The P3 A/B cohort: a stable 50/50 split by a hash of the user id
 * (FNV-1a), assigned once, never re-rolled. Empty id → "rules"
 * (fail closed — an unbound render never joins the bandit cohort).
 */
export function banditCohort(userId: string): "bandit" | "rules" {
  if (!userId) return "rules";
  let hash = 0x811c9dc5;
  for (let i = 0; i < userId.length; i++) {
    hash ^= userId.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0) % 2 === 0 ? "bandit" : "rules";
}

/**
 * Is this send a follow-through — the 2nd user message in a chat
 * the user started from a chip? Only a genuine new message counts:
 * resends (retry / edit / regenerate) re-send an existing turn and
 * are not a new message, and the source chip must be within the
 * 24h window. Returns the chip id when due, else null.
 */
export function followThroughChipId(
  priorUserMessages: number,
  isResend: boolean,
  source: { chipId: string; createdAt: number } | null,
  now: number = Date.now()
): string | null {
  if (isResend || priorUserMessages !== 1 || !source) return null;
  if (now - source.createdAt > FOLLOW_THROUGH_WINDOW_MS) return null;
  return source.chipId;
}

/** One evaluation-log entry: which cohort/ranking produced an outcome. */
export interface BanditEvaluationEvent {
  armId: string;
  kind: BanditEventKind | "impression";
  cohort: "bandit" | "rules";
  rankingOn: boolean;
  at: number;
}

export function buildBanditEvaluationEvent(
  userId: string,
  impressions: number,
  taps: number,
  armId: string,
  kind: BanditEvaluationEvent["kind"],
  now: number = Date.now()
): BanditEvaluationEvent {
  return {
    armId,
    kind,
    cohort: banditCohort(userId),
    rankingOn: banditRankingOn(userId, impressions, taps),
    at: now,
  };
}

/** Cohort-split outcome counts — the readable A/B summary. */
export function summariseBanditEvaluation(
  events: readonly BanditEvaluationEvent[]
): Record<"bandit" | "rules", Record<string, number>> {
  const out: Record<"bandit" | "rules", Record<string, number>> = {
    bandit: {},
    rules: {},
  };
  for (const event of events) {
    out[event.cohort][event.kind] =
      (out[event.cohort][event.kind] ?? 0) + 1;
  }
  return out;
}
