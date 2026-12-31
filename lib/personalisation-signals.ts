/**
 * Personalisation signal store — the local cache mirror for instant
 * ranking (sketch v3 §2). localStorage-first: counts are ranking
 * hints, not user data that must survive — losing them only resets
 * the order to the general/inferred set, never breaks anything.
 *
 * Shape: `{ templateTaps, topicHits, dismissedIds, updatedAt,
 * armImpressions, armStats, pendingFollowThrough }` under key
 * `anvix-personalisation-counts-v1:<userId>` — one key per user
 * (per-user personalisation): the store is bound to the signed-in
 * user (see `setSignalStoreUserId`), unbound reads return an empty
 * store and unbound writes no-op, so one account's taps/topics can
 * never leak into another account's ranking on a shared browser.
 * Legacy payloads under the bare base key are never read. Every
 * helper is safe when localStorage is unavailable (private mode,
 * SSR, tests): reads return an empty store, writes no-op, nothing
 * ever throws.
 */

import {
  cleanInterestLabel,
  dedupeSubsumedLabels,
  normalizeInterestLabel,
  recencyFactor,
} from "./personalisation.ts";
import {
  BANDIT_REWARDS,
  FOLLOW_THROUGH_WINDOW_MS,
  decayFactor,
  type BanditArmState,
  type BanditEvaluationEvent,
  type BanditEventKind,
} from "./ranking-bandit.ts";

export const PERSONALISATION_COUNTS_KEY =
  "anvix-personalisation-counts-v1";

/**
 * The user this store is bound to. ChatLayout binds the signed-in
 * user on every render; AuthProvider unbinds on sign-out. UNBOUND
 * (null) = fail closed: reads return an empty store, writes no-op
 * — a guest render, or a render before the bind lands, can never
 * read or write another user's counts. The store holds no
 * in-memory mirror, so binding is just the key — switching users
 * switches keys, and nothing carries over.
 */
let boundUserId: string | null = null;

/** Bind the signal store to one user (null = unbind, fail closed). */
export function setSignalStoreUserId(userId: string | null): void {
  boundUserId = userId;
}

/** The storage key for the bound user, or null when unbound. */
function storageKey(): string | null {
  return boundUserId === null
    ? null
    : `${PERSONALISATION_COUNTS_KEY}:${boundUserId}`;
}

/** One counted signal: how often + how recently. */
export interface SignalEntry {
  count: number;
  /** Epoch ms of the last hit (0 = never). */
  lastAt: number;
}

export interface SignalStore {
  /** Template/chip taps by template id (`user:<id>` for mine). */
  templateTaps: Record<string, SignalEntry>;
  /** Chat-topic hits by free-text label. */
  topicHits: Record<string, SignalEntry>;
  /**
   * Dismissed suggestion ids (P2 "not interested"): template id →
   * when it was dismissed. A dismissed id scores far below every
   * non-dismissed one (the scorer's dismiss penalty) and never
   * resurfaces above the general set. Dismissing is the implicit
   * correction — no form, no questions.
   */
  dismissedIds: Record<string, { at: number }>;
  /**
   * Ids shown on the last empty-state render, in shown order
   * (rotation memory, fresh feed v5). An id here that was NOT
   * tapped since is an ignored chip — demoted next render.
   */
  lastShownIds: string[];
  /** Epoch ms the last set was shown. */
  lastShownAt: number;
  /**
   * RL P1 (log-only): home-chip impressions by template id — how
   * often each chip was shown (evaluation denominator + the data
   * gate's impression count). Same entry shape as templateTaps.
   * Dynamic chip ids (`dynamic:<slug>`) are never recorded here:
   * they are topics, not template arms.
   */
  armImpressions: Record<string, SignalEntry>;
  /**
   * Bandit ledger — decayed success/failure mass per arm (same
   * shape as `ranking_arm_stats`, migration 0026), cloud-synced
   * via ranking-bandit-sync; ranking reads it past the gate.
   */
  armStats: Record<string, BanditArmState>;
  /**
   * RL P1: which chip started each conversation (the
   * follow-through hookup) — conversation id → source chip +
   * creation time. Consumed on the 2nd user message; entries
   * older than the 24h follow-through window are pruned when a
   * new one lands, so the record never grows without bound.
   */
  pendingFollowThrough: Record<string, ChipSource>;
  /** Capped cohort evaluation log (audit R-RL1). */
  evaluationEvents: BanditEvaluationEvent[];
  /** ISO timestamp of the last write. */
  updatedAt: string;
}

/** One chip-started conversation, awaiting its follow-through check. */
export interface ChipSource {
  chipId: string;
  /** Epoch ms the conversation was created. */
  createdAt: number;
}

export function emptySignalStore(): SignalStore {
  return {
    templateTaps: {},
    topicHits: {},
    dismissedIds: {},
    lastShownIds: [],
    lastShownAt: 0,
    armImpressions: {},
    armStats: {},
    pendingFollowThrough: {},
    evaluationEvents: [],
    updatedAt: new Date().toISOString(),
  };
}

function isSignalEntry(value: unknown): value is SignalEntry {
  if (!value || typeof value !== "object") return false;
  const entry = value as Record<string, unknown>;
  return (
    typeof entry.count === "number" &&
    entry.count >= 0 &&
    typeof entry.lastAt === "number" &&
    entry.lastAt >= 0
  );
}

function asEntryRecord(value: unknown): Record<string, SignalEntry> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return {};
  }
  const out: Record<string, SignalEntry> = {};
  for (const [key, entry] of Object.entries(
    value as Record<string, unknown>
  )) {
    if (key && isSignalEntry(entry)) {
      out[key] = { count: entry.count, lastAt: entry.lastAt };
    }
  }
  return out;
}

function isDismissedEntry(value: unknown): value is { at: number } {
  if (!value || typeof value !== "object") return false;
  const entry = value as Record<string, unknown>;
  return typeof entry.at === "number" && entry.at >= 0;
}

function asDismissedRecord(
  value: unknown
): Record<string, { at: number }> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return {};
  }
  const out: Record<string, { at: number }> = {};
  for (const [key, entry] of Object.entries(
    value as Record<string, unknown>
  )) {
    if (key && isDismissedEntry(entry)) {
      out[key] = { at: entry.at };
    }
  }
  return out;
}

function isBanditArmState(value: unknown): value is BanditArmState {
  if (!value || typeof value !== "object") return false;
  const entry = value as Record<string, unknown>;
  return (
    typeof entry.successes === "number" &&
    entry.successes >= 0 &&
    typeof entry.failures === "number" &&
    entry.failures >= 0 &&
    typeof entry.updatedAt === "number" &&
    entry.updatedAt >= 0
  );
}

function asBanditArmRecord(
  value: unknown
): Record<string, BanditArmState> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return {};
  }
  const out: Record<string, BanditArmState> = {};
  for (const [key, entry] of Object.entries(
    value as Record<string, unknown>
  )) {
    if (key && isBanditArmState(entry)) {
      out[key] = {
        successes: entry.successes,
        failures: entry.failures,
        updatedAt: entry.updatedAt,
      };
    }
  }
  return out;
}

function isChipSource(value: unknown): value is ChipSource {
  if (!value || typeof value !== "object") return false;
  const entry = value as Record<string, unknown>;
  return (
    typeof entry.chipId === "string" &&
    entry.chipId.length > 0 &&
    typeof entry.createdAt === "number" &&
    entry.createdAt >= 0
  );
}

function asChipSourceRecord(value: unknown): Record<string, ChipSource> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return {};
  }
  const out: Record<string, ChipSource> = {};
  for (const [key, entry] of Object.entries(
    value as Record<string, unknown>
  )) {
    if (key && isChipSource(entry)) {
      out[key] = { chipId: entry.chipId, createdAt: entry.createdAt };
    }
  }
  return out;
}

/** Raw read: null when absent, malformed, unbound, or storage unavailable. */
function readRaw(): SignalStore | null {
  try {
    const key = storageKey();
    if (key === null || typeof window === "undefined" || !window.localStorage) {
      return null;
    }
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return null;
    }
    const record = parsed as Record<string, unknown>;
    return {
      templateTaps: asEntryRecord(record.templateTaps),
      topicHits: asEntryRecord(record.topicHits),
      // Dismissals are new in P2: older stored JSON lacks them.
      dismissedIds: asDismissedRecord(record.dismissedIds),
      // Rotation memory is new in v5: older stored JSON lacks it.
      lastShownIds: Array.isArray(record.lastShownIds)
        ? record.lastShownIds.filter(
            (id): id is string => typeof id === "string" && id.length > 0
          )
        : [],
      lastShownAt:
        typeof record.lastShownAt === "number" && record.lastShownAt >= 0
          ? record.lastShownAt
          : 0,
      // RL P1 bandit fields are new: older stored JSON lacks them.
      armImpressions: asEntryRecord(record.armImpressions),
      armStats: asBanditArmRecord(record.armStats),
      pendingFollowThrough: asChipSourceRecord(
        record.pendingFollowThrough
      ),
      evaluationEvents: Array.isArray(record.evaluationEvents)
        ? (record.evaluationEvents.filter(
            (e): e is BanditEvaluationEvent =>
              Boolean(e) && typeof e === "object" &&
              typeof (e as BanditEvaluationEvent).armId === "string"
          ) as BanditEvaluationEvent[]).slice(-500)
        : [],
      updatedAt:
        typeof record.updatedAt === "string"
          ? record.updatedAt
          : new Date().toISOString(),
    };
  } catch {
    // Corrupt JSON / blocked storage: treat as no signals.
    return null;
  }
}

/** Read the store, or an empty store when there is nothing to read. */
export function readSignalStore(): SignalStore {
  return readRaw() ?? emptySignalStore();
}

function writeRaw(store: SignalStore): void {
  try {
    const key = storageKey();
    if (key === null || typeof window === "undefined" || !window.localStorage) return;
    window.localStorage.setItem(key, JSON.stringify(store));
    // Best-effort: drop a legacy payload under the bare base key
    // (written before per-user scoping) so stale pre-scoping
    // counts cannot linger on this browser. Never read, only
    // removed — and only once a bound write has happened.
    window.localStorage.removeItem(PERSONALISATION_COUNTS_KEY);
  } catch {
    // Full / blocked storage: ranking just doesn't persist.
  }
}

function bump(
  record: Record<string, SignalEntry>,
  key: string,
  now: number
): void {
  const prev = record[key];
  record[key] = { count: (prev?.count ?? 0) + 1, lastAt: now };
}

/** Record one template/chip tap. Returns the updated store. */
export function recordTemplateTap(
  templateId: string,
  now: number = Date.now()
): SignalStore {
  const store = readSignalStore();
  if (!templateId) return store;
  bump(store.templateTaps, templateId, now);
  // RL P1 (log-only): the same tap is bandit evidence (+1.0
  // success). Dynamic chips (`dynamic:<slug>`) are topics, not
  // template arms — applyBanditEvent skips them.
  applyBanditEvent(store, templateId, "tap", now);
  store.updatedAt = new Date(now).toISOString();
  writeRaw(store);
  return store;
}

/** Record one hit per label (single read + write). */
export function recordTopicHits(
  labels: string[],
  now: number = Date.now()
): SignalStore {
  const store = readSignalStore();
  let changed = false;
  for (const label of labels) {
    const normalized = normalizeInterestLabel(label);
    if (!normalized) continue;
    bump(store.topicHits, normalized, now);
    changed = true;
  }
  if (!changed) return store;
  store.updatedAt = new Date(now).toISOString();
  writeRaw(store);
  return store;
}

/**
 * Top topic labels by signal strength: log-scaled count + recency,
 * so a much-discussed topic outranks a once-mentioned one and an
 * old topic fades. Ties break alphabetically (stable). At most
 * `limit` labels (default 5). These are the labels P1 ranks with —
 * model-inferred labels (P3) feed the same scorer.
 *
 * A4 item 11: stored keys pre-date the Q2-5 generic-word filter,
 * so they are cleaned through the SAME shared filter on the read
 * path (`cleanInterestLabel`) — stale filler keys like "one" /
 * "check" / "qa2" / "break" never reach the panel, picker or
 * chips again — and merged when two keys clean to one label. A
 * label subsumed by a longer one ("cycles" under "pomodoro
 * cycles") is dropped before the limit is applied, so the limit
 * counts distinct topics, not near-duplicates.
 */
export function topTopicLabels(
  store: SignalStore,
  limit = 5,
  now: number = Date.now()
): string[] {
  const merged = new Map<string, SignalEntry>();
  for (const [rawLabel, entry] of Object.entries(store.topicHits)) {
    const label = cleanInterestLabel(rawLabel);
    if (!label) continue;
    const prev = merged.get(label);
    merged.set(label, {
      count: (prev?.count ?? 0) + entry.count,
      lastAt: Math.max(prev?.lastAt ?? 0, entry.lastAt),
    });
  }
  const ranked = [...merged.entries()]
    .map(([label, entry]) => ({
      label,
      score:
        Math.log1p(entry.count) + recencyFactor(entry.lastAt, now),
    }))
    .sort(
      (a, b) =>
        b.score - a.score || (a.label < b.label ? -1 : a.label > b.label ? 1 : 0)
    )
    .map((entry) => entry.label);
  return dedupeSubsumedLabels(ranked).slice(
    0,
    Math.max(1, Math.min(limit, 10))
  );
}

/**
 * Labels with a topic hit inside the last `windowMs` (default 24h),
 * most recent first. The fresh-feed recency boost applies to these
 * labels only — a topic from yesterday still lifts its items, a
 * topic from last month does not.
 */
export function recentTopicLabels(
  store: SignalStore,
  windowMs: number = 24 * 60 * 60 * 1000,
  now: number = Date.now()
): string[] {
  return Object.entries(store.topicHits)
    .filter(([, entry]) => entry.lastAt > 0 && now - entry.lastAt <= windowMs)
    .sort(
      (a, b) =>
        b[1].lastAt - a[1].lastAt ||
        (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)
    )
    .map(([label]) => label);
}

/**
 * Record the set of chips shown on one empty-state render
 * (rotation memory). No-op when the set is unchanged — the store
 * is written only when the shown set actually moves. Returns the
 * (possibly updated) store. Never throws.
 */
export function recordShownIds(
  ids: string[],
  now: number = Date.now()
): SignalStore {
  const store = readSignalStore();
  const deduped = [...new Set(ids.filter((id) => id.length > 0))];
  if (
    deduped.length === store.lastShownIds.length &&
    deduped.every((id, i) => id === store.lastShownIds[i])
  ) {
    return store;
  }
  store.lastShownIds = deduped;
  store.lastShownAt = now;
  store.updatedAt = new Date(now).toISOString();
  writeRaw(store);
  return store;
}

/**
 * Apply one bandit event to an already-read store (no read, no
 * write — the caller owns persistence). Decays the arm's sums
 * forward to `now` first, then adds the event's reward mass, so
 * the stored sums are always decayed to their last update — the
 * same shape the `ranking_arm_stats` table holds (migration
 * 0026). Returns false (no change) for empty ids and for dynamic
 * chip ids, which are topics, not template arms.
 */
function applyBanditEvent(
  store: SignalStore,
  armId: string,
  kind: BanditEventKind,
  now: number
): boolean {
  if (!armId || armId.startsWith("dynamic:")) return false;
  const reward = BANDIT_REWARDS[kind];
  const prev = store.armStats[armId] ?? {
    successes: 0,
    failures: 0,
    updatedAt: 0,
  };
  const factor =
    prev.updatedAt > 0 ? decayFactor(now - prev.updatedAt) : 1;
  store.armStats[armId] = {
    successes: prev.successes * factor + reward.success,
    failures: prev.failures * factor + reward.failure,
    updatedAt: now,
  };
  return true;
}

/**
 * Record one bandit event for an arm (tap / follow-through /
 * dismiss / ignore), optionally with cohort evaluation metadata.
 * Returns the updated store. Never throws. No-op (no write) for
 * empty or dynamic ids.
 */
export function recordBanditEvaluation(
  event: BanditEvaluationEvent
): SignalStore {
  const store = readSignalStore();
  store.evaluationEvents = [...(store.evaluationEvents ?? []), event].slice(-500);
  store.updatedAt = new Date(event.at).toISOString();
  writeRaw(store);
  return store;
}

export function recordBanditEvent(
  armId: string,
  kind: BanditEventKind,
  now: number = Date.now(),
  evaluation?: Omit<BanditEvaluationEvent, "armId" | "kind" | "at">
): SignalStore {
  const store = readSignalStore();
  if (!applyBanditEvent(store, armId, kind, now)) return store;
  if (evaluation) {
    store.evaluationEvents = [
      ...(store.evaluationEvents ?? []),
      { ...evaluation, armId, kind, at: now },
    ].slice(-500);
  }
  store.updatedAt = new Date(now).toISOString();
  writeRaw(store);
  return store;
}

/**
 * Record one render of the home slate: one impression per shown
 * template arm, plus an ignore (+0.1 failure) for every arm of
 * the PREVIOUS shown set that was not tapped since the show —
 * the same derivation `freshScore` uses for its ignored penalty.
 * Dynamic chip ids are not arms and are ignored here (they ride
 * along in `recordShownIds` for rotation memory only).
 *
 * No-op when the static set is unchanged (set equality): the
 * rotation effect re-runs on re-ranks, and the same slate shown
 * again is not a new impression. Call BEFORE `recordShownIds` —
 * the ignore derivation reads the OLD lastShownIds/lastShownAt.
 * Returns the (possibly updated) store. Never throws.
 */
export function recordArmShown(
  ids: string[],
  now: number = Date.now(),
  evaluation?: Omit<BanditEvaluationEvent, "armId" | "kind" | "at">
): SignalStore {
  const store = readSignalStore();
  const shown = [
    ...new Set(
      ids.filter((id) => id.length > 0 && !id.startsWith("dynamic:"))
    ),
  ];
  const prevStatic = store.lastShownIds.filter(
    (id) => !id.startsWith("dynamic:")
  );
  if (
    shown.length === prevStatic.length &&
    shown.every((id) => prevStatic.includes(id))
  ) {
    return store;
  }
  for (const id of prevStatic) {
    const tap = store.templateTaps[id];
    if (!tap || tap.lastAt <= store.lastShownAt) {
      applyBanditEvent(store, id, "ignore", now);
    }
  }
  for (const id of shown) {
    bump(store.armImpressions, id, now);
    if (evaluation) {
      store.evaluationEvents = [
        ...(store.evaluationEvents ?? []),
        { ...evaluation, armId: id, kind: "impression" as const, at: now },
      ].slice(-500);
    }
  }
  store.updatedAt = new Date(now).toISOString();
  writeRaw(store);
  return store;
}

/**
 * Record one "not interested" dismissal. The id stays dismissed
 * until the store is cleared — re-tapping the same suggestion does
 * not undismiss it; only Clear wipes it. Returns the updated
 * store. Never throws.
 */
export function recordDismissed(
  id: string,
  now: number = Date.now()
): SignalStore {
  const store = readSignalStore();
  if (!id) return store;
  store.dismissedIds = {
    ...(store.dismissedIds ?? {}),
    [id]: { at: now },
  };
  // RL P1 (log-only): the dismissal is bandit evidence (+1.0
  // failure). Dynamic ids are not template arms — skipped.
  applyBanditEvent(store, id, "dismiss", now);
  store.updatedAt = new Date(now).toISOString();
  writeRaw(store);
  return store;
}

/** True when the id was dismissed (and not cleared since). */
export function isDismissed(store: SignalStore, id: string): boolean {
  if (!id) return false;
  return Boolean(store.dismissedIds?.[id]);
}

/** Dismissed ids, in dismissal order (insertion order). */
export function dismissedIdList(store: SignalStore): string[] {
  return Object.keys(store.dismissedIds ?? {});
}

/**
 * Remember which chip started a conversation (RL P1 follow-through
 * hookup): the 2nd user message in this conversation counts as
 * follow-through evidence for that chip. Stale entries (older
 * than the 24h follow-through window) are pruned when a new one
 * lands, so the record never grows without bound. Dynamic chips
 * are topics, not template arms — never recorded. Returns the
 * updated store. Never throws.
 */
export function recordChipSource(
  conversationId: string,
  chipId: string,
  now: number = Date.now()
): SignalStore {
  const store = readSignalStore();
  if (!conversationId || !chipId || chipId.startsWith("dynamic:")) {
    return store;
  }
  for (const [id, entry] of Object.entries(store.pendingFollowThrough)) {
    if (now - entry.createdAt > FOLLOW_THROUGH_WINDOW_MS) {
      delete store.pendingFollowThrough[id];
    }
  }
  store.pendingFollowThrough[conversationId] = {
    chipId,
    createdAt: now,
  };
  store.updatedAt = new Date(now).toISOString();
  writeRaw(store);
  return store;
}

/**
 * Take (read + delete) a conversation's chip source, for the
 * follow-through check on the 2nd user message. One-shot: a 3rd
 * message can never re-trigger it. Returns null when the
 * conversation was not chip-started. Never throws.
 */
export function consumeChipSource(
  conversationId: string
): ChipSource | null {
  const store = readSignalStore();
  const entry = store.pendingFollowThrough[conversationId] ?? null;
  if (!entry) return null;
  delete store.pendingFollowThrough[conversationId];
  store.updatedAt = new Date().toISOString();
  writeRaw(store);
  return entry;
}

/**
 * Best-effort: remove every per-user counts key plus the legacy
 * bare key. A1 item 8: sign-out from a page that never bound the
 * store has no bound key for writeRaw to wipe (it no-ops when
 * unbound), but per-user keys from an earlier bind may still be
 * stored — the clear must sweep them instead. Enumerates via
 * length/key; when enumeration is unavailable the sweep silently
 * does nothing.
 */
function removeAllPerUserKeys(): void {
  try {
    if (typeof window === "undefined" || !window.localStorage) return;
    const storage = window.localStorage;
    const prefix = `${PERSONALISATION_COUNTS_KEY}:`;
    storage.removeItem(PERSONALISATION_COUNTS_KEY);
    if (
      typeof storage.length !== "number" ||
      typeof storage.key !== "function"
    ) {
      return;
    }
    const keys: string[] = [];
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i);
      if (key !== null && key.startsWith(prefix)) keys.push(key);
    }
    for (const key of keys) storage.removeItem(key);
  } catch {
    // Ignore — ranking just falls back to the general set.
  }
}

/**
 * Wipe the whole local signal store — taps, topics, shown-memory
 * AND dismissed ids — and persist the empty store. The ranking
 * falls back to the general set; nothing inferred remains on this
 * device. Returns the empty store. Never throws, including when
 * localStorage is unavailable. Unbound → sweep every per-user key
 * (A1 item 8) instead of no-op'ing.
 */
export function clearSignalStore(): SignalStore {
  try {
    const empty = emptySignalStore();
    if (storageKey() === null) {
      removeAllPerUserKeys();
      return empty;
    }
    writeRaw(empty);
    return empty;
  } catch {
    return emptySignalStore();
  }
}

/**
 * The profile row's durable counts (P3): the store's ranking inputs
 * only — template taps + topic hits. Rotation memory (lastShownIds)
 * and dismissals are per-device / local corrections and are never
 * synced to the profile row.
 */
export function signalCountsForProfile(store: SignalStore): {
  templateTaps: Record<string, SignalEntry>;
  topicHits: Record<string, SignalEntry>;
} {
  return {
    templateTaps: { ...store.templateTaps },
    topicHits: { ...store.topicHits },
  };
}

/**
 * Seed attribution (A1 item 9): which users' counts this device
 * has legitimately handled, and the counts JSON last synced or
 * seeded for each. One global key — deliberately NOT per-user:
 * the question at seed time is "has this device ever seen counts
 * for the signing-in user?", and a per-user key cannot answer
 * that for a user with no local store yet. The gate is
 * set-membership, not fingerprint equality: a matching fingerprint
 * would block a legitimate cross-device update (another device
 * moved the row's counts), while a user the device never saw is
 * exactly the poisoned-row shape (a row copied from another
 * user's sync). Fresh device (no key at all) seeds freely, so
 * legitimate cross-device restore keeps working. Bounded to the
 * most recent 8 users. Never throws; never read as labels.
 */
export const PERSONALISATION_SEED_KEY = "anvix-personalisation-seed-v1";
const MAX_SEED_USERS = 8;

/** userId → counts JSON last synced/seeded for that user on this device. */
export function readSeedAttribution(): Record<string, string> {
  try {
    if (typeof window === "undefined" || !window.localStorage) return {};
    const raw = window.localStorage.getItem(PERSONALISATION_SEED_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return {};
    }
    const out: Record<string, string> = {};
    for (const [userId, json] of Object.entries(
      parsed as Record<string, unknown>
    )) {
      if (userId && typeof json === "string") out[userId] = json;
    }
    return out;
  } catch {
    return {};
  }
}

/** Remember that this device synced/seeded these counts for this user. Never throws. */
export function recordSeedAttribution(
  userId: string,
  countsJson: string
): void {
  try {
    if (
      !userId ||
      typeof window === "undefined" ||
      !window.localStorage
    ) {
      return;
    }
    const users = readSeedAttribution();
    users[userId] = countsJson;
    const ids = Object.keys(users);
    if (ids.length > MAX_SEED_USERS) {
      for (const id of ids.slice(0, ids.length - MAX_SEED_USERS)) {
        delete users[id];
      }
    }
    window.localStorage.setItem(
      PERSONALISATION_SEED_KEY,
      JSON.stringify(users)
    );
  } catch {
    // Full / blocked storage: seeding just stays unguarded.
  }
}

/**
 * Seed the local store from the profile row's counts (P3 restore
 * path): only when the local store holds NO taps and NO topic hits
 * yet — a fresh device or cleared storage. When the local store
 * already has signals, the profile counts are left alone (no merge:
 * last-write-wins across devices would silently drop the other
 * device's newer taps). Only the counts keys are seeded — a
 * dismissal or rotation memory recorded locally before the (async)
 * profile load resolves survives (P1-5): the old whole-store
 * replace wiped a just-recorded dismissal and the chip resurfaced.
 * Returns true when it seeded. Never throws.
 *
 * A1 item 9: when `options.userId` is given, the seed is gated on
 * the device's seed attribution — if this device has handled
 * counts for other users but never for this one, the row's counts
 * cannot be attributed to this user on this device (the poisoned-
 * row shape: a copy of another user's counts) and the seed is
 * refused — the store starts empty and this user's own chats
 * rebuild it. Without a userId (older callers / tests) the gate
 * does not apply.
 */
export function seedSignalCounts(
  counts: {
    templateTaps?: Record<string, SignalEntry>;
    topicHits?: Record<string, SignalEntry>;
  },
  options?: { userId?: string }
): boolean {
  try {
    const store = readSignalStore();
    if (
      Object.keys(store.templateTaps).length > 0 ||
      Object.keys(store.topicHits).length > 0
    ) {
      return false;
    }
    const templateTaps = asEntryRecord(counts.templateTaps);
    const topicHits = asEntryRecord(counts.topicHits);
    if (
      Object.keys(templateTaps).length === 0 &&
      Object.keys(topicHits).length === 0
    ) {
      return false;
    }
    if (options?.userId) {
      const users = readSeedAttribution();
      const seen = Object.keys(users);
      if (seen.length > 0 && users[options.userId] === undefined) {
        return false;
      }
    }
    writeRaw({
      ...store,
      templateTaps,
      topicHits,
      updatedAt: new Date().toISOString(),
    });
    if (options?.userId) {
      recordSeedAttribution(
        options.userId,
        JSON.stringify({ templateTaps, topicHits })
      );
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * One arm's cloud ledger row, ready to seed (RL P2 restore path):
 * the decayed success/failure sums + the raw impression count for
 * one arm, as `ranking_arm_stats` holds them (migration 0026).
 * Taps are NOT seeded here — taps live in templateTaps and are
 * seeded by `seedSignalCounts` from the profile row; the cloud
 * row's taps column is the evaluation numerator only.
 */
export interface ArmStatsSeed {
  armId: string;
  successes: number;
  failures: number;
  impressions: number;
  /** Epoch ms the cloud sums were last updated. */
  updatedAt: number;
}

/**
 * Seed the local bandit ledger from the cloud rows (P2 restore
 * path): only when the local store holds NO arm stats and NO arm
 * impressions yet — a fresh device or cleared storage. When the
 * local store already has ledger data, the cloud rows are left
 * alone (no merge: last-write-wins across devices would silently
 * drop the other device's newer events). Only the ledger keys are
 * seeded — taps, topics, dismissals and rotation memory recorded
 * locally survive, same as `seedSignalCounts`. Returns true when
 * it seeded. Never throws.
 *
 * A1 item 9: when `options.userId` is given, the seed is gated on
 * the device's seed attribution, exactly like `seedSignalCounts`
 * — if this device has handled counts for other users but never
 * for this one, the rows cannot be attributed to this user on this
 * device (the poisoned-row shape) and the seed is refused; the
 * store starts empty and this user's own behaviour rebuilds it.
 * Without a userId (older callers / tests) the gate does not apply.
 */
export function seedArmStats(
  rows: ArmStatsSeed[],
  options?: { userId?: string }
): boolean {
  try {
    const store = readSignalStore();
    // Merge, don't only-seed-empty (audit): per arm keep the newer
    // ledger state and the larger impression count, so multi-device
    // ledgers converge instead of diverging.
    const armStats: Record<string, BanditArmState> = { ...store.armStats };
    const armImpressions: Record<string, SignalEntry> = {
      ...store.armImpressions,
    };
    for (const row of rows) {
      if (
        !row ||
        typeof row !== "object" ||
        typeof row.armId !== "string" ||
        !row.armId ||
        row.armId.startsWith("dynamic:") ||
        typeof row.successes !== "number" ||
        !(row.successes >= 0) ||
        typeof row.failures !== "number" ||
        !(row.failures >= 0) ||
        typeof row.impressions !== "number" ||
        !(row.impressions >= 0) ||
        typeof row.updatedAt !== "number" ||
        !(row.updatedAt >= 0)
      ) {
        continue;
      }
      const local = armStats[row.armId];
      if (!local || row.updatedAt > local.updatedAt) {
        armStats[row.armId] = {
          successes: row.successes,
          failures: row.failures,
          updatedAt: row.updatedAt,
        };
      }
      const localImp = armImpressions[row.armId];
      if (!localImp || row.impressions > localImp.count) {
        armImpressions[row.armId] = {
          count: row.impressions,
          lastAt: Math.max(row.updatedAt, localImp?.lastAt ?? 0),
        };
      }
    }
    if (
      Object.keys(armStats).length === 0 &&
      Object.keys(armImpressions).length === 0
    ) {
      return false;
    }
    if (options?.userId) {
      const users = readSeedAttribution();
      const seen = Object.keys(users);
      if (seen.length > 0 && users[options.userId] === undefined) {
        return false;
      }
    }
    writeRaw({
      ...store,
      armStats,
      armImpressions,
      updatedAt: new Date().toISOString(),
    });
    return true;
  } catch {
    return false;
  }
}
