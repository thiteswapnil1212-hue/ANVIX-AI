import { NextResponse } from "next/server";

import { enforceRateLimit } from "@/lib/rate-limit";
import {
  encryptApiKey,
  getByokEncryptionSecret,
  keyLast4,
} from "@/lib/byok/crypto";
import {
  fetchStoredByokKey,
  getStoredKeyStatus,
  isValidGeminiKeyFormat,
  verifyGeminiKey,
} from "@/lib/byok/key-resolution";
import {
  createAuthedServerClient,
  getBearerToken,
  verifyAccessToken,
} from "@/lib/supabase/server";
import { saveOwnByokKey } from "@/lib/byok/save-key";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * BYOK management — `GET` status, `POST` save (verify first), `DELETE`
 * revoke. All server-side; the plaintext key is accepted here, verified
 * against Google, encrypted, and stored — it is never logged and never
 * sent back to the client. The client only ever sees `hasKey`,
 * `keyStatus`, `keyLast4` ("…wXYZ") and `verifiedAt`.
 *
 * Requires sign-in (a stored key belongs to a user) and a configured
 * `BYOK_ENCRYPTION_KEY`. Without the encryption secret the route says
 * so with a 503 instead of storing anything weakly. Without the
 * `user_api_keys` table (migration 0005_byok_keys.sql not run yet) it
 * also says so, instead of failing silently.
 *
 * GET also reports `keyStatus` (A-P2-12): "ok" / "undecryptable" /
 * "absent" / "unknown" — a stored key that no longer decrypts (e.g.
 * the server's encryption key was rotated) is reported as
 * undecryptable instead of looking like a healthy stored key, so
 * Settings can warn and the user re-saves instead of silently
 * burning the shared key.
 */

function jsonError(error: string, status: number) {
  return NextResponse.json({ error }, { status });
}

async function requireUserId(request: Request): Promise<string | null> {
  const token = getBearerToken(request);
  if (!token) return null;
  return verifyAccessToken(token);
}

function isMissingTableError(error: unknown): boolean {
  const code =
    error && typeof error === "object" && "code" in error
      ? String((error as { code: unknown }).code)
      : "";
  const message =
    error instanceof Error
      ? error.message
      : error && typeof error === "object" && "message" in error
        ? String((error as { message: unknown }).message)
        : "";
  return (
    code === "PGRST205" ||
    code === "42P01" ||
    /relation .* does not exist|Could not find the table/i.test(message)
  );
}

export async function GET(request: Request) {
  // F6 residual: only POST was limited, so this cheap status read
  // could be hammered forever. 30/min matches GET /api/usage —
  // far above legit use (Settings reads it once per load) — and
  // runs before auth, like POST's limiter, so unauthenticated
  // hammering is absorbed by the IP bucket, not the DB read.
  // /api/user-keys re-exports this GET, so it is covered too.
  const limited = await enforceRateLimit(request, "byok-status", 30, 60_000);
  if (limited) return limited;

  const userId = await requireUserId(request);
  if (!userId) {
    return jsonError("Sign in to manage your API key.", 401);
  }

  const secret = getByokEncryptionSecret();
  const token = getBearerToken(request);
  const stored = await fetchStoredByokKey(userId, token);

  return NextResponse.json({
    provider: "gemini",
    encryptionConfigured: secret !== null,
    hasKey: stored !== null,
    // A-P2-12: a stored key that no longer decrypts is surfaced,
    // not hidden behind hasKey: true.
    keyStatus: getStoredKeyStatus(stored?.encryptedKey ?? null, secret),
    keyLast4: stored?.keyLast4 ?? null,
    verifiedAt: stored?.verifiedAt ?? null,
  });
}

export async function POST(request: Request) {
  // Each attempt verifies the pasted key against Google — cap it so a
  // script cannot burn the shared verification path. 10/hour is far
  // above legit use (paste, maybe a typo retry or two).
  const limited = await enforceRateLimit(request, "byok-verify", 10, 3_600_000);
  if (limited) return limited;

  const userId = await requireUserId(request);
  if (!userId) {
    return jsonError("Sign in to save your own API key.", 401);
  }

  const secret = getByokEncryptionSecret();
  if (!secret) {
    return jsonError(
      "Your own key can't be stored on this deployment yet — the server's BYOK encryption is not configured. The shared key stays the default.",
      503
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonError("Invalid JSON body.", 400);
  }

  const key =
    body && typeof body === "object" && "key" in body
      ? (body as { key: unknown }).key
      : undefined;
  if (typeof key !== "string" || !key.trim()) {
    return jsonError("Paste your Gemini API key first.", 400);
  }

  if (!isValidGeminiKeyFormat(key)) {
    return jsonError(
      "That doesn't look like a Gemini API key (it starts with AIza).",
      400
    );
  }

  const check = await verifyGeminiKey(key.trim());
  if (!check.valid) {
    return jsonError(check.error ?? "Google rejected this key.", 400);
  }

  let encrypted: string;
  try {
    encrypted = encryptApiKey(key.trim(), secret);
  } catch {
    return jsonError("Could not store the key. Please try again.", 500);
  }

  const token = getBearerToken(request);
  const client = createAuthedServerClient(token);
  if (!client) {
    return jsonError("Could not reach the database. Please try again.", 500);
  }

  const verifiedAt = new Date().toISOString();
  // Storage switch lives in lib (saveOwnByokKey): migration 0040
  // dual-path — save_own_byok_key RPC first, legacy upsert only
  // while the function does not exist; real errors never fall back.
  const saved = await saveOwnByokKey(client, {
    userId,
    provider: "gemini",
    encryptedKey: encrypted,
    keyHint: keyLast4(key),
  });
  if (!saved.ok) {
    if (isMissingTableError(saved.error)) {
      return jsonError(
        "Your own key can't be stored on this deployment yet. Your key was verified but not stored.",
        503
      );
    }
    console.error("[ANVIX BYOK] Failed to store key:", saved.error);
    return jsonError("Could not store the key. Please try again.", 500);
  }

  return NextResponse.json({
    hasKey: true,
    keyLast4: keyLast4(key),
    verifiedAt,
  });
}

export async function DELETE(request: Request) {
  // Audit 2026-12-31 M5: DELETE was the only BYOK method without a
  // limiter (also exposed via /api/user-keys re-export). 10/min is
  // far above legit use (one deliberate revoke click).
  const limited = await enforceRateLimit(request, "byok-delete", 10, 60_000);
  if (limited) return limited;

  const userId = await requireUserId(request);
  if (!userId) {
    return jsonError("Sign in to manage your API key.", 401);
  }

  const token = getBearerToken(request);
  const client = createAuthedServerClient(token);
  if (!client) {
    return jsonError("Could not reach the database. Please try again.", 500);
  }

  const { error } = await client
    .from("user_api_keys")
    .delete()
    .eq("user_id", userId);

  if (error && !isMissingTableError(error)) {
    console.error("[ANVIX BYOK] Failed to revoke key:", error);
    return jsonError("Could not remove the key. Please try again.", 500);
  }

  return NextResponse.json({ hasKey: false });
}
