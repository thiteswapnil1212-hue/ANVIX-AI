/**
 * Durable delete intent (audit 2026-12-31 S5).
 *
 * A conversation deletion used to live only in memory
 * (knownCloudIdsRef): reload/crash inside the debounce, or a
 * failed delete, resurrected the chat. Tombstones persist the
 * intent per user in localStorage until the cloud delete is
 * confirmed, so the next load/flush can replay it. Per-user
 * keyed; unbound/legacy keys are never read.
 */

const TOMBSTONE_KEY = "anvix-delete-tombstones-v1";
const MAX_TOMBSTONES = 200;

export interface DeleteTombstone {
  conversationId: string;
  at: number;
}

function storageKey(userId: string): string {
  return `${TOMBSTONE_KEY}:${userId}`;
}

export function readDeleteTombstones(userId: string): DeleteTombstone[] {
  try {
    if (!userId || typeof window === "undefined") return [];
    const raw = window.localStorage.getItem(storageKey(userId));
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (entry): entry is DeleteTombstone =>
        Boolean(entry) &&
        typeof entry === "object" &&
        typeof (entry as DeleteTombstone).conversationId === "string" &&
        typeof (entry as DeleteTombstone).at === "number"
    );
  } catch {
    return [];
  }
}

function write(userId: string, tombstones: DeleteTombstone[]): void {
  try {
    if (!userId || typeof window === "undefined") return;
    window.localStorage.setItem(
      storageKey(userId),
      JSON.stringify(tombstones.slice(-MAX_TOMBSTONES))
    );
  } catch {
    // Storage unavailable: intent stays memory-only (old behaviour).
  }
}

/** Record delete intent BEFORE attempting the cloud delete. */
export function recordDeleteTombstone(
  userId: string,
  conversationId: string,
  now: number = Date.now()
): void {
  if (!conversationId) return;
  const existing = readDeleteTombstones(userId).filter(
    (t) => t.conversationId !== conversationId
  );
  write(userId, [...existing, { conversationId, at: now }]);
}

/** Clear intent once the cloud delete is confirmed. */
export function clearDeleteTombstone(
  userId: string,
  conversationId: string
): void {
  write(
    userId,
    readDeleteTombstones(userId).filter(
      (t) => t.conversationId !== conversationId
    )
  );
}

/** Ids with pending delete intent — filter these from any list. */
export function pendingDeleteIds(userId: string): Set<string> {
  return new Set(readDeleteTombstones(userId).map((t) => t.conversationId));
}
