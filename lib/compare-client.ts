import { getAuthHeaders } from "./api/auth-headers.ts";

/**
 * Client for `/api/compare` (OpenRouter, BYOK only).
 *
 * The user's own OpenRouter key is kept in this browser's
 * localStorage only, and sent to ANVIX's own /api/compare route for
 * one request at a time — it is never sent anywhere else, never
 * stored server-side, and never logged. (The BYOK server store
 * exists for Gemini keys; this OpenRouter key remains browser-only
 * by design, scoped per user below.)
 */

const OPENROUTER_KEY_STORAGE = "anvix-openrouter-key";

/**
 * Per-user binding (audit C3): a plaintext key under a global key
 * leaks to the next account on a shared browser. Bound id scopes
 * storage; unbound fails closed and the legacy global key is
 * removed, never read. Bind on sign-in, unbind on sign-out.
 */
let boundCompareUserId: string | null = null;
export function setCompareKeyUserId(userId: string | null): void {
  boundCompareUserId = userId;
  try {
    if (typeof window !== "undefined") {
      window.localStorage.removeItem(OPENROUTER_KEY_STORAGE);
    }
  } catch { /* ignore */ }
}
function compareKeyStorageKey(): string | null {
  return boundCompareUserId
    ? `${OPENROUTER_KEY_STORAGE}:${boundCompareUserId}`
    : null;
}

export function getStoredOpenRouterKey(): string {
  if (typeof window === "undefined") return "";
  try {
    const key = compareKeyStorageKey();
    if (!key) return "";
    return window.localStorage.getItem(key) ?? "";
  } catch {
    return "";
  }
}

export function saveStoredOpenRouterKey(key: string): void {
  if (typeof window === "undefined") return;
  try {
    const storageKey = compareKeyStorageKey();
    if (!storageKey) return;
    if (key.trim()) {
      window.localStorage.setItem(storageKey, key.trim());
    } else {
      window.localStorage.removeItem(storageKey);
    }
  } catch {
    // Private mode / full storage: the key just doesn't persist.
  }
}

/** Remove the stored compare key (sign-out / account deletion, P2-18). */
export function clearStoredOpenRouterKey(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(OPENROUTER_KEY_STORAGE);
    const key = compareKeyStorageKey();
    if (key) window.localStorage.removeItem(key);
  } catch {
    // Private mode / full storage: nothing to clear.
  }
}

export type CompareResult = {
  model: string;
  content: string;
  note?: string;
};

export class CompareError extends Error {
  needsKey: boolean;

  constructor(message: string, needsKey = false) {
    super(message);
    this.name = "CompareError";
    this.needsKey = needsKey;
  }
}

type CompareErrorBody = {
  error?: string;
  needsKey?: boolean;
};

/** Ask one `:free` OpenRouter model the same prompt. Opt-in only. */
export async function requestCompare(
  prompt: string,
  model: string,
  openRouterKey: string,
  options: { signal?: AbortSignal } = {}
): Promise<CompareResult> {
  const response = await fetch("/api/compare", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(await getAuthHeaders()),
    },
    body: JSON.stringify({ prompt, model, openRouterKey }),
    signal: options.signal,
  });

  let data: CompareErrorBody & Partial<CompareResult> = {};
  try {
    data = (await response.json()) as typeof data;
  } catch {
    // Keep the fallback message below.
  }

  if (!response.ok) {
    throw new CompareError(
      data.error ?? "Compare failed. Please try again.",
      data.needsKey ?? false
    );
  }

  if (!data.content || !data.model) {
    throw new CompareError("Compare returned no answer. Please try again.");
  }

  return { model: data.model, content: data.content, note: data.note };
}
