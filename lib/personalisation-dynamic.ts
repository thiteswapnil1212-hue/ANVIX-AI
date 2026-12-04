/**
 * Dynamic suggestion chips (P4) — follow-ups on the user's OWN
 * recent topics, not a fixed library.
 *
 * Static templates can only be RANKED: with 18 fixed templates, two
 * users with nothing in common would still see the same general
 * templates in a different order. Dynamic chips close that gap —
 * they are built per user from (a) their recent conversation titles
 * (what they actually asked about) and (b) their inferred labels
 * (the P1–P3 ranking inputs: local topic labels + model-inferred
 * labels). The content itself comes from the user's own history, so
 * the system works for ANY topic — no list, no categories, and no
 * profession examples anywhere (sketch v5 hard rule).
 *
 * This module is pure logic: no network, no storage, no model call.
 * Chips are built deterministically from labels + recent topics
 * already on hand (counting / rules / inference outputs from
 * P1–P3). Cold start (no titles, no labels) yields ZERO dynamic
 * chips — the static general set only, no filler, no fake content.
 *
 * Fresh-feed rules (sketch v5 §4) apply exactly as for static
 * chips: fresh computation per render, rotation (chips shown last
 * time yield to fresh ones, so the exact same set never repeats
 * twice in a row), and dismiss (a dismissed chip never resurfaces).
 * Taps are recorded with the same `recordTemplateTap` counting as
 * static chips — the chip id is stable and namespaced
 * (`dynamic:<slug>`), so there is no second counting system.
 */

import {
  canonicalWord,
  labelsForMessage,
  matchScore,
  normalizeInterestLabel,
} from "./personalisation.ts";

/** At most this many dynamic chips per render (static top 6 stay). */
export const MAX_DYNAMIC_CHIPS = 2;
/** How many recent conversations are considered, newest first. */
export const MAX_DYNAMIC_RECENT_CONVERSATIONS = 5;
/** Chip id namespace — stable per topic, never collides with a template id. */
export const DYNAMIC_CHIP_ID_PREFIX = "dynamic:";
/**
 * Dedupe threshold: a candidate counts as the same topic as a
 * static chip (or another candidate) when at least half of its
 * tokens appear in the other text. Single-word topics need an exact
 * word match; a multi-word title needs a real overlap, not one
 * stray shared word ("time" must not kill a gardening chip).
 */
export const DYNAMIC_DEDUPE_THRESHOLD = 0.5;
/** Placeholder titles carry no topic signal — never a chip. */
export const DYNAMIC_GENERIC_TITLE = "New chat";
/**
 * At most this many content words in a dynamic chip label — the
 * label names the topic, it does not restate the title.
 */
export const DYNAMIC_CHIP_LABEL_MAX_WORDS = 4;
/**
 * At most this many characters in a dynamic chip label, prefix
 * included. Sizing: the chip is text-xs in a max-w-2xl row inside
 * an overflow-hidden empty state, so a much longer label spills
 * past a phone-width viewport and is clipped at the edge — the
 * live "Continue: ghar me tulsi ka paudha kaise lagaye, simple
 * steps me batao" chip (69 chars). 36 chars ≈ 36 × ~6px + ~48px
 * of icon/padding ≈ 265px: fits a 320px phone with room to
 * spare, and two such chips fit the 672px desktop row side by
 * side. Whole words only — never a mid-word cut.
 */
export const DYNAMIC_CHIP_LABEL_MAX_CHARS = 36;

/** One topic a dynamic chip can be built from, in the user's own words. */
export interface DynamicTopic {
  /** The topic phrase — a conversation title or an inferred label. */
  phrase: string;
  /** Where the topic came from. */
  source: "recent-chat" | "inferred-label";
  /** Epoch ms the topic was last seen (0 = unknown). */
  lastAt: number;
}

/** One dynamic suggestion chip: label to show + prompt to send. */
export interface DynamicChip {
  /** Stable namespaced id (`dynamic:<slug>`) — the tap/dismiss key. */
  id: string;
  /** Short follow-up-style label, in the user's own words. */
  label: string;
  /** Natural follow-up question sent when the chip is tapped. */
  prompt: string;
  /** The source topic phrase (for dedupe + transparency). */
  topic: string;
  source: DynamicTopic["source"];
}

/**
 * Stable namespaced id for a topic phrase: the phrase normalised
 * to a kebab slug. Same phrase → same id, every render, so taps
 * and dismissals count against one stable key. "" when the phrase
 * carries no usable slug (blank / punctuation-only).
 */
export function dynamicChipId(phrase: string): string {
  const slug = normalizeInterestLabel(phrase)
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/, "");
  return slug ? `${DYNAMIC_CHIP_ID_PREFIX}${slug}` : "";
}

/**
 * The topic's content words, in the user's own words and casing,
 * first-appearance order: the shared stopword filter from
 * `labelsForMessage` drops the filler ("me", "ka", "kaise",
 * "batao", "to", "in", …) and folds spelling variants, and each
 * surviving word is shown as the user actually typed it — the
 * label reads like their topic, not a lowercased keyword list.
 * [] when the phrase carries no content word at all (only
 * stopwords). Words are kept whole or dropped whole, never cut.
 */
export function shortTopicWords(phrase: string): string[] {
  const content = labelsForMessage(phrase);
  if (content.length === 0) return [];
  // Display form per content word: the phrase's own casing, first
  // occurrence. Keys are canonical (so "dukaan" in the phrase
  // matches the folded content word "dukan"); a word with no raw
  // match (e.g. split on an apostrophe) falls back to the content
  // word itself.
  const display = new Map<string, string>();
  for (const raw of phrase.split(/\s+/)) {
    const word = raw.replace(/^[^a-zA-Z0-9]+|[^a-zA-Z0-9]+$/g, "");
    if (!word) continue;
    const key = canonicalWord(word.toLowerCase());
    if (!display.has(key)) display.set(key, word);
  }
  return content.map((word) => display.get(word) ?? word);
}

/**
 * Follow-up-style label for one topic, in the user's own words.
 * A recent chat is picked up where it left off; an inferred label
 * is an invitation to go deeper. NEVER a fixed template title.
 *
 * SHORTENED (F4): the label is NOT the full title — a long title
 * used to render clipped at the screen edge ("Continue: ghar me
 * tulsi ka paudha kaise lagaye, simple steps me batao", 69
 * chars). The label keeps at most 4 content words and 36
 * characters total, dropping whole words only, never mid-word;
 * a title already that short is shown in full. ONLY the label
 * shortens: the prompt sent on tap (`dynamicChipPrompt`) still
 * carries the FULL phrase, so nothing about the topic is lost.
 * A phrase with no content word at all yields "" (no chip) — the
 * raw phrase is never echoed as a label (P1-6: "More on lagaye").
 */
export function dynamicChipLabel(topic: DynamicTopic): string {
  const phrase = topic.phrase.trim();
  const prefix =
    topic.source === "recent-chat" ? "Continue: " : "More on ";
  const words = shortTopicWords(phrase);
  if (words.length === 0) return "";
  let label = prefix;
  let kept = 0;
  for (const word of words) {
    if (kept >= DYNAMIC_CHIP_LABEL_MAX_WORDS) break;
    const next = kept === 0 ? `${prefix}${word}` : `${label} ${word}`;
    // Always keep the first content word whole (never a mid-word
    // cut, even if it alone is long); further words only when the
    // whole label still fits the chip.
    if (kept > 0 && next.length > DYNAMIC_CHIP_LABEL_MAX_CHARS) break;
    label = next;
    kept += 1;
  }
  return label;
}

/**
 * Natural follow-up question sent when the chip is tapped. The
 * prompt is self-contained (the tap starts a NEW conversation, so
 * it restates the topic rather than assuming shared context).
 */
export function dynamicChipPrompt(topic: DynamicTopic): string {
  const phrase = topic.phrase.trim();
  return topic.source === "recent-chat"
    ? `We were talking about "${phrase}". Help me take it further — what's the next step?`
    : `Help me go deeper on ${phrase} — what should I know or do next?`;
}

/**
 * Recent-chat topics from the conversation list ChatLayout already
 * loads (sorted newest-first by updatedAt). Titles are the user's
 * own words (first words of their first message); placeholder
 * "New chat" rows and blank titles carry no signal and are
 * skipped. At most `limit` conversations (default 5). The input is
 * re-sorted by updatedAt inside, so callers need not pre-sort.
 */
export function recentChatTopics(
  conversations: readonly {
    title: string;
    updatedAt: string;
  }[],
  limit: number = MAX_DYNAMIC_RECENT_CONVERSATIONS
): DynamicTopic[] {
  const sorted = [...conversations].sort(
    (a, b) =>
      new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
  );
  const out: DynamicTopic[] = [];
  for (const conversation of sorted) {
    if (out.length >= Math.max(0, limit)) break;
    const phrase = conversation.title.trim();
    if (!phrase || phrase === DYNAMIC_GENERIC_TITLE) continue;
    const lastAt = Date.parse(conversation.updatedAt);
    out.push({
      phrase,
      source: "recent-chat",
      lastAt: Number.isNaN(lastAt) ? 0 : lastAt,
    });
  }
  return out;
}

export interface BuildDynamicChipsInput {
  /**
   * Candidate topics in priority order — recent chats first, then
   * inferred labels as the exploration pool. [] = cold start.
   */
  topics: readonly DynamicTopic[];
  /**
   * Texts of the static chips shown in the same render (title +
   * description each): a dynamic chip never repeats a topic the
   * static set already shows.
   */
  staticTexts: readonly string[];
  /** Dismissed chip ids (P2) — dismissed dynamics never resurface. */
  dismissedIds?: readonly string[];
  /** Ids shown on the last render (rotation memory, P1). */
  lastShownIds?: readonly string[];
  /** Cap per render (default MAX_DYNAMIC_CHIPS). */
  limit?: number;
}

/** True when two phrases are the same topic (either direction scores at/above threshold). */
function sameTopic(a: string, b: string): boolean {
  return (
    matchScore(a, b) >= DYNAMIC_DEDUPE_THRESHOLD ||
    matchScore(b, a) >= DYNAMIC_DEDUPE_THRESHOLD
  );
}

/**
 * Build the dynamic chips for one render, from the user's own
 * topics only — no fixed library is ever consulted.
 *
 * - Cold start (no topics): [] — static general set only.
 * - No content word: a topic that is only stopwords (e.g. a bare
 *   verb) is skipped — it never renders as a chip (P1-6).
 * - Dedupe: a topic already covered by a static chip in this
 *   render, or by an earlier accepted dynamic chip, is skipped —
 *   the same topic is never shown twice.
 * - Dismiss: a dismissed id is skipped outright (the P2 × sinks
 *   it the same way it sinks a static chip).
 * - Rotation: candidates NOT shown last render come first, so the
 *   exact same dynamic set never repeats twice in a row while
 *   there are fresh topics to show; last-render chips are the
 *   fallback when the user has few topics.
 * - Cap: at most `limit` (default 2) chips.
 */
export function buildDynamicChips(
  input: BuildDynamicChipsInput
): DynamicChip[] {
  const {
    topics,
    staticTexts,
    dismissedIds = [],
    lastShownIds = [],
    limit = MAX_DYNAMIC_CHIPS,
  } = input;
  const take = Math.max(0, limit);
  if (take === 0 || topics.length === 0) return [];

  const dismissedSet = new Set(dismissedIds);
  const lastShownSet = new Set(lastShownIds);
  const accepted: DynamicChip[] = [];
  const seenIds = new Set<string>();

  for (const topic of topics) {
    const phrase = topic.phrase.trim();
    if (!phrase) continue;
    const id = dynamicChipId(phrase);
    if (!id || seenIds.has(id) || dismissedSet.has(id)) continue;
    if (
      staticTexts.some((text) => matchScore(phrase, text) >= DYNAMIC_DEDUPE_THRESHOLD)
    ) {
      continue;
    }
    if (accepted.some((chip) => sameTopic(phrase, chip.topic))) {
      continue;
    }
    // P1-6: a topic with no content word (only stopwords, e.g. a
    // bare verb like "lagaye") has no label — it is skipped, never
    // rendered as "More on <verb>".
    const label = dynamicChipLabel({ ...topic, phrase });
    if (!label) continue;
    seenIds.add(id);
    accepted.push({
      id,
      label,
      prompt: dynamicChipPrompt({ ...topic, phrase }),
      topic: phrase,
      source: topic.source,
    });
  }

  // Rotation: fresh topics first, last-render topics as fallback.
  const fresh = accepted.filter((chip) => !lastShownSet.has(chip.id));
  const shown = accepted.filter((chip) => lastShownSet.has(chip.id));
  return [...fresh, ...shown].slice(0, take);
}
