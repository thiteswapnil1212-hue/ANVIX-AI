/**
 * Pure row mappers for cloud persistence (`lib/supabase/cloud.ts`).
 *
 * Kept dependency-free — no Supabase client, no `@/` imports — so the
 * mapping logic unit-tests under plain `node --test` without a network
 * or env. `cloud.ts` owns the IO; this module owns the shapes.
 *
 * Shapes mirror the browser-local types in
 * `lib/chat/chat-state.ts` (`ChatMessage`): thinking and
 * sources are assistant-only display data, attachments are user-only
 * name + type (never file bytes). The `messages` columns come from
 * migration 0002; compare_prompt / generated_image from migration
 * 0019; pinned from migration 0020. Rows written before a migration
 * (or read from a deployment whose SQL was never applied) come back
 * without the new columns — every mapper treats them as absent
 * instead of throwing. Follow-up chips (`follow_ups`, migration
 * 0036) follow the same rule.
 */

export interface CloudMessageSource {
  title: string;
  uri: string;
}

export interface CloudMessageAttachment {
  name: string;
  mimeType: string;
}

/** A Pollinations image generated for a message (assistant only).
 *  Mirrors `GeneratedImage` in lib/image-client.ts (kept local so
 *  this module stays dependency-free). The stored `url` is the
 *  canonical Pollinations URL (sourceUrl), never a blob: URL. */
export interface CloudMessageGeneratedImage {
  url: string;
  sourceUrl: string;
  prompt: string;
}

export interface CloudMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  createdAt: string;
  /** Thought-summary text (assistant only). */
  thinking?: string;
  /** Grounded web sources (assistant only). */
  sources?: CloudMessageSource[];
  /** Files attached to this message (user only; name + type, no data). */
  attachments?: CloudMessageAttachment[];
  /** Chat mode the message was generated under (e.g. "smart"). */
  mode?: string;
  /** The user prompt this answer replies to (assistant only;
   *  migration 0019). Compare asks one OpenRouter model this prompt
   *  only — without the column the button vanished on reload. */
  comparePrompt?: string;
  /** A Pollinations image generated for this message (assistant
   *  only; migration 0019). */
  generatedImage?: CloudMessageGeneratedImage;
  /** Pinned/bookmarked by the user (migration 0020). Absent on rows
   *  written before the live apply — unpinned. */
  pinned?: boolean;
  /** Follow-up suggestion chips for this answer (assistant only;
   *  migration 0036; I3). Persisted by the cloud sync — absent
   *  means "not requested yet", so the "Suggest follow-ups" button
   *  shows. An empty result from the model is never stored (the
   *  button stays for a retry), so a stored array is never empty.
   *  Contrast with `variants` on ChatMessage, which is session-only
   *  and has no column. */
  followUps?: string[];
}

export interface CloudProfile {
  email: string | null;
  displayName: string | null;
  /** Sign-in provider that created the account ("email", "google"). */
  provider?: string | null;
  /** When the account was created (ISO timestamp). */
  createdAt?: string | null;
  /** Global instructions injected into every system prompt. */
  customInstructions?: string | null;
  /** Default chat mode ("fast" | "smart" | "deep"). */
  defaultChatMode?: string;
  /** Default thinking choice ("off" | "fast" | "deep"). */
  defaultThinking?: string;
  /**
   * Model-inferred interest labels (migration 0022, open vocabulary).
   * Absent before the live apply — the app shows the general set.
   */
  inferredInterests?: string[] | null;
  /** Last inference run, ISO timestamp (migration 0022). */
  interestsUpdatedAt?: string | null;
  /**
   * Durable usage counts (migration 0022, P3): the local signal
   * store's ranking inputs, mirrored so a cleared device can seed
   * from the profile row. Absent before the live apply.
   */
  personalisationCounts?: ProfilePersonalisationCounts | null;
}

/**
 * Usage counts on the profile row (migration 0022
 * `personalisation_counts jsonb`, P3). Mirrors the local signal
 * store's durable inputs only — `{ templateTaps, topicHits }`,
 * each entry `{ count, lastAt }`. Rotation memory and dismissals
 * stay local-only in v1 and are never stored here.
 */
export interface ProfilePersonalisationCounts {
  templateTaps: Record<string, { count: number; lastAt: number }>;
  topicHits: Record<string, { count: number; lastAt: number }>;
}

/** A `messages` row as PostgREST returns it (jsonb comes back untyped). */
export interface MessageRow {
  id: string;
  conversation_id: string;
  role: "user" | "assistant";
  content: string;
  created_at: string;
  thinking?: string | null;
  sources?: unknown;
  attachments?: unknown;
  mode?: string | null;
  compare_prompt?: string | null;
  generated_image?: unknown;
  pinned?: boolean | null;
  follow_ups?: unknown;
}

/** A `profiles` row as PostgREST returns it. */
export interface ProfileRow {
  email: string | null;
  display_name: string | null;
  provider?: string | null;
  created_at?: string | null;
  custom_instructions?: string | null;
  default_chat_mode?: string | null;
  default_thinking?: string | null;
  inferred_interests?: string[] | null;
  interests_updated_at?: string | null;
  personalisation_counts?: unknown;
}

/** DESIGN.md §3.2: sources are capped in code, not in SQL. */
export const MAX_CLOUD_MESSAGE_SOURCES = 20;

function asSource(value: unknown): CloudMessageSource | null {
  if (!value || typeof value !== "object") return null;
  const entry = value as Record<string, unknown>;
  if (typeof entry.title !== "string" || typeof entry.uri !== "string") {
    return null;
  }
  return { title: entry.title, uri: entry.uri };
}

function asAttachment(value: unknown): CloudMessageAttachment | null {
  if (!value || typeof value !== "object") return null;
  const entry = value as Record<string, unknown>;
  if (typeof entry.name !== "string" || typeof entry.mimeType !== "string") {
    return null;
  }
  return { name: entry.name, mimeType: entry.mimeType };
}

function asGeneratedImage(
  value: unknown
): CloudMessageGeneratedImage | null {
  if (!value || typeof value !== "object") return null;
  const entry = value as Record<string, unknown>;
  if (
    typeof entry.url !== "string" ||
    typeof entry.sourceUrl !== "string" ||
    typeof entry.prompt !== "string"
  ) {
    return null;
  }
  return {
    url: entry.url,
    sourceUrl: entry.sourceUrl,
    prompt: entry.prompt,
  };
}

function asMappedArray<T>(
  value: unknown,
  coerce: (entry: unknown) => T | null,
  limit: number
): T[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const out: T[] = [];
  for (const entry of value) {
    const mapped = coerce(entry);
    if (mapped) out.push(mapped);
    if (out.length >= limit) break;
  }
  return out;
}

/** Map a text[] column: non-empty string entries only, capped. */
function asStringArray(value: unknown, limit = 20): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const out: string[] = [];
  for (const entry of value) {
    if (typeof entry === "string" && entry) out.push(entry);
    if (out.length >= limit) break;
  }
  return out;
}

/** One validated `{ count, lastAt }` entry of the counts column. */
function asCountEntry(value: unknown):
  | { count: number; lastAt: number }
  | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return undefined;
  }
  const entry = value as Record<string, unknown>;
  if (
    typeof entry.count !== "number" ||
    entry.count < 0 ||
    typeof entry.lastAt !== "number" ||
    entry.lastAt < 0
  ) {
    return undefined;
  }
  return { count: entry.count, lastAt: entry.lastAt };
}

/** One validated `{ key: { count, lastAt } }` map of the counts column. */
function asCountRecord(
  value: unknown
): Record<string, { count: number; lastAt: number }> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return {};
  }
  const out: Record<string, { count: number; lastAt: number }> = {};
  for (const [key, entry] of Object.entries(
    value as Record<string, unknown>
  )) {
    if (!key) continue;
    const valid = asCountEntry(entry);
    if (valid) out[key] = valid;
  }
  return out;
}

/**
 * Map the `personalisation_counts` jsonb column: only the two
 * known keys survive, each entry validated; anything malformed
 * reads as an empty map instead of throwing.
 */
export function asPersonalisationCounts(
  value: unknown
): ProfilePersonalisationCounts | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return undefined;
  }
  const record = value as Record<string, unknown>;
  return {
    templateTaps: asCountRecord(record.templateTaps),
    topicHits: asCountRecord(record.topicHits),
  };
}

/** Follow-up chips (migration 0036, I3): the same limits
 *  `parseFollowUps` enforces on the model's reply — at most 3
 *  strings of 3–80 chars, trimmed. Anything else reads as absent:
 *  a non-array, an empty array (`[]` is the column default and
 *  means "not requested yet"), or a list with nothing valid left
 *  after cleaning all map to `undefined`, so a hand-edited or
 *  legacy row never renders garbage chips and the button stays. */
export const MAX_CLOUD_MESSAGE_FOLLOW_UPS = 3;
export const MIN_CLOUD_MESSAGE_FOLLOW_UP_LENGTH = 3;
export const MAX_CLOUD_MESSAGE_FOLLOW_UP_LENGTH = 80;

export function asFollowUps(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const out: string[] = [];
  for (const entry of value) {
    if (typeof entry !== "string") continue;
    const trimmed = entry.trim();
    if (
      trimmed.length < MIN_CLOUD_MESSAGE_FOLLOW_UP_LENGTH ||
      trimmed.length > MAX_CLOUD_MESSAGE_FOLLOW_UP_LENGTH
    ) {
      continue;
    }
    out.push(trimmed);
    if (out.length >= MAX_CLOUD_MESSAGE_FOLLOW_UPS) break;
  }
  return out.length > 0 ? out : undefined;
}

/** Map one `messages` row to the app's `CloudMessage` shape. */
export function mapMessageRow(row: MessageRow): CloudMessage {
  const message: CloudMessage = {
    id: row.id,
    role: row.role,
    content: row.content,
    createdAt: row.created_at,
  };
  if (typeof row.thinking === "string" && row.thinking) {
    message.thinking = row.thinking;
  }
  const sources = asMappedArray(
    row.sources,
    asSource,
    MAX_CLOUD_MESSAGE_SOURCES
  );
  if (sources !== undefined) message.sources = sources;
  const attachments = asMappedArray(row.attachments, asAttachment, 10);
  if (attachments !== undefined) message.attachments = attachments;
  if (typeof row.mode === "string" && row.mode) message.mode = row.mode;
  if (typeof row.compare_prompt === "string" && row.compare_prompt) {
    message.comparePrompt = row.compare_prompt;
  }
  const generatedImage = asGeneratedImage(row.generated_image);
  if (generatedImage) message.generatedImage = generatedImage;
  if (row.pinned === true) message.pinned = true;
  const followUps = asFollowUps(row.follow_ups);
  if (followUps !== undefined) message.followUps = followUps;
  return message;
}

/** Map one `profiles` row to the app's `CloudProfile` shape. */
export function mapProfileRow(row: ProfileRow): CloudProfile {
  const profile: CloudProfile = {
    email: row.email,
    displayName: row.display_name,
  };
  if (typeof row.provider === "string" && row.provider) {
    profile.provider = row.provider;
  }
  if (typeof row.created_at === "string" && row.created_at) {
    profile.createdAt = row.created_at;
  }
  if (typeof row.custom_instructions === "string") {
    profile.customInstructions = row.custom_instructions;
  }
  if (typeof row.default_chat_mode === "string" && row.default_chat_mode) {
    profile.defaultChatMode = row.default_chat_mode;
  }
  if (typeof row.default_thinking === "string" && row.default_thinking) {
    profile.defaultThinking = row.default_thinking;
  }
  const inferred = asStringArray(row.inferred_interests);
  if (inferred !== undefined) profile.inferredInterests = inferred;
  if (
    typeof row.interests_updated_at === "string" &&
    row.interests_updated_at
  ) {
    profile.interestsUpdatedAt = row.interests_updated_at;
  }
  const counts = asPersonalisationCounts(row.personalisation_counts);
  if (counts !== undefined) profile.personalisationCounts = counts;
  return profile;
}

/**
 * Build the insert row for one message. New columns are omitted when
 * the message does not carry them, so the database defaults apply
 * (`sources` / `attachments` default `[]`, `mode` defaults
 * `'smart'`); `thinking` is null for user messages. A generated
 * image whose url is still a session blob: URL is stored by its
 * canonical sourceUrl instead (same rule as toPersistableImage in
 * image-client; inlined here so this module stays dependency-free) —
 * a blob: URL dies on reload and would persist a dead image.
 */
export function toMessageInsertRow(
  message: CloudMessage,
  conversationId: string,
  userId: string
): Record<string, unknown> {
  const row: Record<string, unknown> = {
    id: message.id,
    conversation_id: conversationId,
    user_id: userId,
    role: message.role,
    content: message.content,
    created_at: message.createdAt,
  };
  if (message.thinking !== undefined) row.thinking = message.thinking;
  if (message.sources !== undefined) {
    row.sources = message.sources.slice(0, MAX_CLOUD_MESSAGE_SOURCES);
  }
  if (message.attachments !== undefined) row.attachments = message.attachments;
  if (message.mode !== undefined) row.mode = message.mode;
  if (message.comparePrompt !== undefined) {
    row.compare_prompt = message.comparePrompt;
  }
  if (message.generatedImage !== undefined) {
    const image = message.generatedImage;
    row.generated_image =
      image.url.startsWith("blob:") && image.sourceUrl
        ? { ...image, url: image.sourceUrl }
        : image;
  }
  if (message.pinned !== undefined) row.pinned = message.pinned;
  // Follow-ups (migration 0036, I3): omit when undefined — exactly
  // like the folder/tags/forked_from known-only columns — so a
  // device that loaded the message before the chips existed cannot
  // wipe stored chips by re-syncing it. Omit an empty array too:
  // `[]` is never written (an empty model result leaves followUps
  // undefined so the button stays for a retry), so a stored row is
  // never `[]` on purpose and there is no "clear the chips" write.
  if (message.followUps !== undefined && message.followUps.length > 0) {
    row.follow_ups = message.followUps.slice(
      0,
      MAX_CLOUD_MESSAGE_FOLLOW_UPS
    );
  }
  return row;
}

/**
 * True when a PostgREST/Postgres error means a column does not
 * exist on this deployment. Tightened (audit S3): the old
 * /column/i match downgraded reads to legacy on ANY error merely
 * mentioning "column". Only PGRST204 / 42703 or the specific
 * missing-column message shapes count.
 */
export function isMissingColumnError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const record = error as Record<string, unknown>;
  if (record.code === "PGRST204" || record.code === "42703") return true;
  const message =
    typeof record.message === "string" ? record.message : "";
  return (
    /could not find the '[^']+' column/i.test(message) ||
    /column [\w."]+ does not exist/i.test(message) ||
    /column '[^']+' of relation/i.test(message)
  );
}

/** The missing column's name when the error names it, else null. */
export function missingColumnName(error: unknown): string | null {
  if (!error || typeof error !== "object") return null;
  const record = error as Record<string, unknown>;
  const text = [record.message, record.details, record.hint]
    .filter((v): v is string => typeof v === "string")
    .join(" ");
  const match =
    text.match(/could not find the '([a-z_][a-z0-9_]*)' column/i) ??
    text.match(/column (?:[a-z_][a-z0-9_]*\.)?"?([a-z_][a-z0-9_]*)"? does not exist/i) ??
    text.match(/'([a-z_][a-z0-9_]*)' column of/i);
  return match?.[1] ?? null;
}

/**
 * Drop only the named missing column from a select list (audit
 * S3: legacy fallback was all-or-nothing — one missing column
 * stripped chips/thinking/sources/pinned on reload). Returns the
 * reduced list, or null when the column is unknown/not present.
 */
export function dropMissingColumn(
  columns: string,
  error: unknown
): string | null {
  const name = missingColumnName(error);
  if (!name) return null;
  const parts = columns.split(",").map((c) => c.trim());
  if (!parts.includes(name)) return null;
  const reduced = parts.filter((c) => c !== name);
  return reduced.length > 0 ? reduced.join(", ") : null;
}
