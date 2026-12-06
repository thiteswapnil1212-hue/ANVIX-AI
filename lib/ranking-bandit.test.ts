import test from "node:test";
import assert from "node:assert/strict";

import {
  BANDIT_ENABLED,
  BANDIT_MAX,
  BANDIT_REWARDS,
  BANDIT_TAU_MS,
  FOLLOW_THROUGH_WINDOW_MS,
  MIN_BANDIT_IMPRESSIONS,
  MIN_BANDIT_TAPS,
  banditCohort,
  banditGateOn,
  banditRankingOn,
  banditTerm,
  decayFactor,
  decayedValue,
  followThroughChipId,
  sampleBeta,
} from "./ranking-bandit.ts";

// Pins for the RL P1 bandit core (log-only): the reward map, the
// 14-day decay, the Beta sampler's distribution, the capped term,
// the data gate, the stable cohort hash, and the follow-through
// rule. Ranking reads none of this in P1 — these pins exist so P2
// can switch the ranking on against a proven core.

const NOW = 1_800_000_000_000;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Deterministic random source (mulberry32) for distribution tests. */
function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function mean(samples: number[]): number {
  return samples.reduce((sum, value) => sum + value, 0) / samples.length;
}

test("bandit rewards match the plan weights", () => {
  assert.deepEqual(BANDIT_REWARDS.tap, { success: 1.0, failure: 0 });
  assert.deepEqual(BANDIT_REWARDS["follow-through"], {
    success: 1.0,
    failure: 0,
  });
  assert.deepEqual(BANDIT_REWARDS.dismiss, { success: 0, failure: 1.0 });
  assert.deepEqual(BANDIT_REWARDS.ignore, { success: 0, failure: 0.1 });
});

test("bandit decay is 1 when fresh and 1/e at one tau", () => {
  assert.equal(decayFactor(0), 1);
  assert.equal(decayFactor(-DAY_MS), 1);
  assert.ok(Math.abs(decayFactor(BANDIT_TAU_MS) - 1 / Math.E) < 1e-9);
  assert.ok(
    Math.abs(decayFactor(2 * BANDIT_TAU_MS) - 1 / (Math.E * Math.E)) < 1e-9
  );
  assert.equal(BANDIT_TAU_MS, 14 * DAY_MS);
});

test("decayed value is zero without a value or a timestamp", () => {
  assert.equal(decayedValue(0, NOW, NOW), 0);
  assert.equal(decayedValue(5, 0, NOW), 0);
  assert.equal(decayedValue(5, NOW, NOW), 5);
  assert.ok(
    Math.abs(decayedValue(10, NOW - BANDIT_TAU_MS, NOW) - 10 / Math.E) <
      1e-9
  );
});

test("beta sampler mean matches alpha/(alpha+beta)", () => {
  const random = seededRandom(42);
  const samples = Array.from({ length: 3000 }, () =>
    sampleBeta(5, 2, random)
  );
  assert.ok(samples.every((value) => value >= 0 && value <= 1));
  assert.ok(Math.abs(mean(samples) - 5 / 7) < 0.04);
  const uniform = Array.from({ length: 3000 }, () =>
    sampleBeta(1, 1, random)
  );
  assert.ok(Math.abs(mean(uniform) - 0.5) < 0.04);
});

test("beta sampler is degenerate-safe", () => {
  assert.equal(sampleBeta(0, 1), 0.5);
  assert.equal(sampleBeta(1, 0), 0.5);
  assert.equal(sampleBeta(-1, 2), 0.5);
});

test("bandit term is capped at 2.0 and near the cap with huge successes", () => {
  const random = seededRandom(7);
  const cold = Array.from({ length: 2000 }, () =>
    banditTerm(null, NOW, random)
  );
  assert.ok(cold.every((value) => value >= 0 && value <= BANDIT_MAX));
  assert.ok(Math.abs(mean(cold) - 1.0) < 0.05);
  const loved = banditTerm(
    { successes: 1000, failures: 0, updatedAt: NOW },
    NOW,
    random
  );
  assert.ok(loved > 1.9);
  const hated = banditTerm(
    { successes: 0, failures: 1000, updatedAt: NOW },
    NOW,
    random
  );
  assert.ok(hated < 0.1);
});

test("bandit term decays old evidence toward the prior", () => {
  const random = seededRandom(11);
  const fresh = Array.from({ length: 2000 }, () =>
    banditTerm({ successes: 10, failures: 0, updatedAt: NOW }, NOW, random)
  );
  const stale = Array.from({ length: 2000 }, () =>
    banditTerm(
      { successes: 10, failures: 0, updatedAt: NOW - BANDIT_TAU_MS },
      NOW,
      random
    )
  );
  // Fresh: Beta(11, 1) mean ≈ 1.83. One tau old: successes decay
  // to 10/e ≈ 3.68, Beta(4.68, 1) mean ≈ 1.65 — lower, not zero.
  assert.ok(mean(fresh) > 1.7);
  assert.ok(mean(stale) < mean(fresh));
  assert.ok(mean(stale) > 1.4);
});

test("bandit gate needs both thresholds on the user's own totals", () => {
  assert.equal(
    banditGateOn(MIN_BANDIT_IMPRESSIONS, MIN_BANDIT_TAPS),
    true
  );
  assert.equal(
    banditGateOn(MIN_BANDIT_IMPRESSIONS - 1, MIN_BANDIT_TAPS),
    false
  );
  assert.equal(
    banditGateOn(MIN_BANDIT_IMPRESSIONS, MIN_BANDIT_TAPS - 1),
    false
  );
  assert.equal(banditGateOn(0, 0), false);
  assert.equal(banditGateOn(500, 50), true);
});

test("bandit cohort is stable per user and split across users", () => {
  assert.equal(banditCohort("user-1"), banditCohort("user-1"));
  assert.equal(banditCohort(""), "rules");
  const cohorts = Array.from({ length: 200 }, (_, i) =>
    banditCohort(`user-${i}`)
  );
  const banditCount = cohorts.filter((c) => c === "bandit").length;
  assert.ok(banditCount > 60 && banditCount < 140);
});

test("bandit cohort pins known users, so a hash change is caught (RL P2)", () => {
  // Pinned assignments (FNV-1a over the user id): if the hash or the
  // split ever changes, these fail loudly instead of silently
  // re-rolling every user's P3 cohort mid-evaluation.
  assert.equal(banditCohort("user-1"), "bandit");
  assert.equal(banditCohort("user-2"), "rules");
  assert.equal(banditCohort("user-3"), "bandit");
  assert.equal(banditCohort("alice"), "rules");
  assert.equal(banditCohort("bob"), "bandit");
  assert.equal(banditCohort("carol"), "bandit");
  assert.equal(banditCohort("dave"), "rules");
  // 50/50 holds at scale (exactly 500/1000 for `user-<n>` ids).
  const cohorts = Array.from({ length: 1000 }, (_, i) =>
    banditCohort(`user-${i}`)
  );
  const banditCount = cohorts.filter((c) => c === "bandit").length;
  assert.ok(banditCount > 400 && banditCount < 600);
});

test("banditRankingOn needs switch + gate + bandit cohort, all three (RL P2)", () => {
  // The kill-switch ships on: flipping it is the revert, and this
  // pin makes the flip a deliberate test change, not a quiet edit.
  assert.equal(BANDIT_ENABLED, true);
  // Bandit cohort, at the gate: on.
  assert.equal(banditRankingOn("user-1", 100, 10), true);
  assert.equal(banditRankingOn("user-1", 1000, 100), true);
  // Below either gate threshold: off, even in the bandit cohort.
  assert.equal(banditRankingOn("user-1", 99, 10), false);
  assert.equal(banditRankingOn("user-1", 100, 9), false);
  assert.equal(banditRankingOn("user-1", 0, 0), false);
  // Rules cohort, far past the gate: off forever (the P3 control).
  assert.equal(banditRankingOn("user-2", 1000, 100), false);
  // Unbound: off (fail closed — a guest render never joins).
  assert.equal(banditRankingOn("", 1000, 100), false);
});

test("follow-through is due only on a genuine 2nd message in window", () => {
  const source = { chipId: "dsa-practice", createdAt: NOW };
  assert.equal(followThroughChipId(1, false, source, NOW), "dsa-practice");
  assert.equal(followThroughChipId(0, false, source, NOW), null);
  assert.equal(followThroughChipId(2, false, source, NOW), null);
  assert.equal(followThroughChipId(1, true, source, NOW), null);
  assert.equal(followThroughChipId(1, false, null, NOW), null);
  assert.equal(
    followThroughChipId(
      1,
      false,
      { chipId: "dsa-practice", createdAt: NOW - FOLLOW_THROUGH_WINDOW_MS - 1 },
      NOW
    ),
    null
  );
  assert.equal(
    followThroughChipId(
      1,
      false,
      { chipId: "dsa-practice", createdAt: NOW - FOLLOW_THROUGH_WINDOW_MS },
      NOW
    ),
    "dsa-practice"
  );
});
