/**
 * Personalisation signal store — the local cache mirror for instant
 * ranking (sketch v3 §2). localStorage-first: counts are ranking
 * hints, not user data that must survive — losing them only resets
 * the order to the general/inferred set, never breaks anything.
 *
 * Shape: `{ templateTaps, topicHits, dismissedIds, updatedAt }` under key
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
  /** ISO timestamp of the last write. */
  updatedAt: string;
}

export function emptySignalStore(): SignalStore {
  return {
    templateTaps: {},
    topicHits: {},
    dismissedIds: {},
    lastShownIds: [],
    lastShownAt: 0,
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
  store.updatedAt = new Date(now).toISOString();
  writeRaw(store);
  return store;
}

/** Record one topic hit (label is normalised first). */
export function recordTopicHit(
  label: string,
  now: number = Date.now()
): SignalStore {
  const store = readSignalStore();
  const normalized = normalizeInterestLabel(label);
  if (!normalized) return store;
  bump(store.topicHits, normalized, now);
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
