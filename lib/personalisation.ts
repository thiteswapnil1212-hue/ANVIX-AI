/**
 * Personalisation foundation — open-vocabulary interest labels
 * inferred from behaviour (Instagram-style: never ask, only observe).
 *
 * There is NO fixed taxonomy here: no interest enum, no fixed list,
 * no keyword map per interest, no user-set interest handling. Labels
 * are free text in the user's own terms — whatever profession or
 * topic they actually discuss ("python", "biryani", "CA prep").
 *
 * This module is pure logic: no network, no storage, no model.
 * The model inference (Gemini flash-lite, occasional, cached) lives
 * server-side in P2; what lives here is the deterministic fallback
 * (frequency extraction from the user's own recent messages) and the
 * text-similarity helper P3 uses to rank items against the labels.
 * New users with no behaviour yet get the GENERAL neutral set.
 */

import { banditTerm, type BanditArmState } from "./ranking-bandit.ts";

/** One inferred interest label — free text, open vocabulary. */
export type InterestLabel = string;

/**
 * Small English + common Hinglish stopword set for the fallback
 * extractor. These are filler words that carry no topic signal;
 * everything else is a candidate label. Kept deliberately short —
 * over-filtering would eat real topics.
 */
const STOPWORDS: ReadonlySet<string> = new Set([
  // English
  "a", "an", "the", "and", "or", "but", "if", "then", "else", "for",
  "of", "to", "in", "on", "at", "by", "with", "from", "as", "is",
  "am", "are", "was", "were", "be", "been", "being", "do", "does",
  "did", "have", "has", "had", "will", "would", "can", "could",
  "should", "shall", "may", "might", "must", "i", "me", "my", "we",
  "you", "he", "she", "it", "they", "this", "that", "these", "those",
  "there", "here", "what", "when", "where", "why", "how", "who",
  "whom", "which", "not", "no", "yes", "please", "help", "give",
  "get", "make", "want", "need", "like", "just", "very", "really",
  "also", "more", "most", "some", "any", "all", "about", "into",
  "over", "under", "after", "before", "between", "through", "during",
  "each", "every", "other", "another", "same", "such", "only", "own",
  "too", "so", "than", "now", "today",
  // Generic English words (Q2-5): number words, reply verbs,
  // filler verbs and generic adjectives/nouns that carry no topic
  // signal on their own — the QA panel showed "qa2", "check",
  // "fast", "one", "reply" as topics from a test prompt like
  // "QA2 fast check: what is 17 + 25? Reply in one short
  // sentence". One word standing alone is not a topic; the real
  // topic word next to it ("cricket", "biryani", "tomatoes")
  // still survives. Deliberately NOT here (same collision rule
  // as the F5 exclusions — if in doubt, keep the word):
  // "fast" (fasting), "show" (a TV show), "go" (the game / the
  // language), "simple" and "new" (pinned as content words by
  // the F5 / dynamic-chip tests), "best" (same — "Best time to
  // water plants" keeps "Best" in the chip label), "complete",
  // "guide", "basics", "tips" (same). Known trade-off: WORD_SYNONYMS folds
  // "cheque" to "check", so cheque-talk now yields no label —
  // the filler verb is far more common than the bank noun.
  "one", "two", "three", "four", "five", "six", "seven",
  "eight", "nine", "ten", "eleven", "twelve", "thirteen",
  "fourteen", "fifteen", "sixteen", "seventeen", "eighteen",
  "nineteen", "twenty", "zero",
  "first", "second", "third", "fourth", "fifth", "sixth",
  "seventh", "eighth", "ninth", "tenth",
  "once", "twice", "hundred", "thousand",
  "reply", "replies", "replied", "replying",
  "respond", "responds", "responded", "responding",
  "response", "responses",
  "answer", "answers", "answered", "answering",
  "ask", "asks", "asked", "asking",
  "tell", "tells", "told", "telling",
  "say", "says", "said", "saying",
  "explain", "explains", "explained", "explaining",
  "describe", "describes", "described", "describing",
  "check", "checks", "checked", "checking",
  "find", "finds", "found", "finding",
  "search", "searches", "searched", "searching",
  "look", "looks", "looked", "looking",
  "try", "tries", "tried", "trying",
  "use", "uses", "used", "using",
  "provide", "provides", "provided", "providing",
  "list", "lists", "listed", "listing",
  "share", "shares", "shared", "sharing",
  "open", "opens", "opened", "opening",
  "start", "starts", "started", "starting",
  "begin", "begins", "began", "beginning",
  "come", "comes", "came", "coming",
  "take", "takes", "took", "taking",
  // A4 item 11: "break" showed as a topic fragment ("More on
  // break") from "take a break"-style messages — a generic verb
  // like "take" above. The noun sense is covered by the adjacent
  // word ("coffee break" keeps "coffee", "spring break" keeps
  // "spring"); a bare "break" on its own is not a topic.
  "break", "breaks", "broke", "broken", "breaking",
  "short", "long", "easy", "quick", "brief", "detailed",
  "general", "basic", "full",
  "good", "great", "nice", "important", "different",
  "possible", "sure", "fine", "ok", "okay",
  "little", "small", "big", "large", "many", "much", "few",
  "question", "questions", "sentence", "sentences",
  "word", "words", "example", "examples",
  "thing", "things", "stuff", "way", "ways",
  // Hinglish
  "kya", "hai", "hain", "ka", "ki", "ke", "se", "me", "mein", "ne",
  "ko", "aur", "bhi", "yeh", "ye", "woh", "wo", "mujhe", "mera",
  "meri", "mere", "tera", "teri", "aap", "tum", "hum", "karo",
  "karna", "kar", "batao", "bata", "chahiye", "rahe", "raha", "rahi",
  "tha", "thi", "the", "hoga", "honge", "karke", "liye", "paas",
  "bahut", "zyada", "thoda", "accha", "acha", "nahi", "nahin",
  "kyun", "kaise", "kab", "kahan", "kisko", "kis", "jo", "jab",
  "phir", "abhi", "bas", "sirf", "ya", "yaar",
  // Hinglish verb forms (F5): imperatives, infinitives and common
  // conjugations of everyday request verbs. Without these, a verb
  // like "lagaye" ("how to plant") survives frequency counting and
  // becomes a nonsense label ("More on lagaye"). Deliberately NOT
  // here: bare stems that double as real topics — "sun" (the sun),
  // "aata" (flour), "jati" (caste). "liye" already sits above.
  // P2-1: the same collision class, excluded the same way —
  // "gaya" (Bodh Gaya), "diya" (lamp / a name), "khol" (drum);
  // weaker, but still real words first: "lana", "liya", "aaya",
  // "hota", "gaye". Filtering them would eat the topic itself.
  "lagaye", "lagana", "lagao", "lagayein", "lagayen", "lagaya",
  "lagayi", "lagta", "lagti", "lagte",
  "jao", "jaana", "jana", "jaaye", "jaayein", "jaayen",
  "gayi", "jata", "jate",
  "aao", "aana", "ana", "aaye", "aayein", "aayen", "aayi",
  "aati", "aate",
  "likho", "likhna", "likha", "likhe", "likhen", "likh",
  "padho", "padhna", "padha", "padhe", "padhen", "padh",
  "samjhao", "samajhna", "samjha", "samjhe", "samjho", "samajh",
  "suno", "sunna", "suna", "sune",
  "dekho", "dekhna", "dekha", "dekhe", "dekh",
  "kholo", "kholna", "khola", "khole",
  "kare", "karen", "kiya", "kiye", "karta", "karti", "karte",
  "karunga", "karungi",
  "bataye", "batana", "batayein", "batayen", "bataya", "batayi",
  "bolo", "bolna", "bola", "bole", "bol",
  "lo", "lena", "le",
  "dena", "diye", "de",
  "banao", "banana", "bana", "banaye", "banayein", "banayen",
  "banaya", "banayi",
  "dikhao", "dikhana", "dikha", "dikhe", "dikhai",
  "sikhao", "sikhana", "sikhna", "sikha", "sikhe", "seekho",
  "seekhna", "seekha",
  "chalao", "chalana", "chalaye", "chalaya",
  "bhejo", "bhejna", "bheja", "bheje",
  "lao", "laya", "layi", "laaye",
  "dhoondo", "dhoondhna",
  "socho", "sochna", "socha", "soche",
  "hoti", "hote", "hua", "hui", "hue",
]);

/** Lowercase word tokens minus stopwords, digits, 1-letter bits
 *  and short code-like tokens (a 1–3 letter run + digits, e.g.
 *  "qa2", "v2", "p1" — test/session/version codes, not topics;
 *  longer mixed tokens like "python3" / "covid19" and digit-first
 *  ones like "3d" still survive), with spelling variants folded
 *  to their shared word. */
function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(
      (token) =>
        token.length >= 2 &&
        !STOPWORDS.has(token) &&
        !/^\d+$/.test(token) &&
        !/^[a-z]{1,3}\d+$/.test(token)
    )
    .map((token) => canonicalWord(token));
}

/**
 * Normalise one label: trim, lowercase, collapse inner whitespace.
 * Blank input normalises to "" (callers drop it).
 */
export function normalizeInterestLabel(label: string): string {
  return label.trim().toLowerCase().replace(/\s+/g, " ");
}

/**
 * Normalise a list of labels and dedupe it, keeping first-seen
 * order. Blank labels are dropped.
 */
export function normalizeInterestLabels(labels: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const label of labels) {
    const normalized = normalizeInterestLabel(label);
    if (!normalized || seen.has(normalized)) continue;
    seen.add(normalized);
    out.push(normalized);
  }
  return out;
}

/**
 * Drop a label whose every word already appears in another label
 * of the list — the shorter label adds nothing the longer one
 * does not already name ("cycles" under "pomodoro cycles",
 * "france" under "capital france"). The longer, more specific
 * label is kept; order is first-seen. A4 item 11: the stored
 * QA labels held both "cycles" and "pomodoro cycles" as separate
 * topics, and the panel showed both.
 */
export function dedupeSubsumedLabels(labels: string[]): string[] {
  const normalized = normalizeInterestLabels(labels);
  return normalized.filter((label) => {
    const words = label.split(" ");
    return !normalized.some((other) => {
      const otherWords = other.split(" ");
      // Strictly longer only: two same-length word permutations
      // ("a b" vs "b a") subsume each other, and dropping both
      // would lose the topic entirely.
      return (
        otherWords.length > words.length &&
        words.every((word) => otherWords.includes(word))
      );
    });
  });
}

/**
 * Day-stable seed for the fresh feed (A4 item 13): the epoch ms of
 * local midnight for `now`. The exploration picks are stable
 * within one day and change the next day — a `Date.now()` seed at
 * mount reshuffled the whole chip set on every reload, so the home
 * chips looked different on each visit for no reason.
 */
export function daySeedMs(now: number = Date.now()): number {
  const day = new Date(now);
  day.setHours(0, 0, 0, 0);
  return day.getTime();
}

/**
 * Deterministic fallback extractor: stopword removal + word
 * frequency over the user's own recent messages. Returns the top
 * labels by frequency (ties broken alphabetically, so the result is
 * stable run to run), at most `limit` (default 5, clamped to 1–5).
 * Returns [] when there is no topic signal — never a guess. Labels
 * are single words: short, open-vocabulary topic terms.
 */
export function extractInterestLabels(
  messages: string[],
  limit = 5
): string[] {
  const counts = new Map<string, number>();
  for (const message of messages) {
    // Count once per message: a word repeated inside one message
    // is not a recurring topic.
    for (const token of new Set(tokenize(message))) {
      counts.set(token, (counts.get(token) ?? 0) + 1);
    }
  }
  const capped = Math.max(1, Math.min(limit, 5));
  // Noise gate (audit): single-occurrence words are not labels.
  return [...counts.entries()].filter(([, count]) => count >= 2)
    .sort(
      (a, b) =>
        b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)
    )
    .slice(0, capped)
    .map(([token]) => token);
}

/**
 * Text similarity between one inferred label and an item's own text
 * (P3 passes title + description). Simple token overlap: the share
 * of the label's tokens that appear in the text, 0–1. An exact topic
 * match scores 1, an unrelated item scores 0, a partial match scores
 * in between. Empty label → 0. No embeddings in v1.
 */
export function matchScore(label: string, text: string): number {
  const labelTokens = new Set(tokenize(label));
  if (labelTokens.size === 0) return 0;
  const textTokens = new Set(tokenize(text));
  let hits = 0;
  for (const token of labelTokens) {
    if (textTokens.has(token)) hits += 1;
  }
  return hits / labelTokens.size;
}

// ------------------------------------------------------- rules (level b)

/**
 * RULES — synonym normalisation only (inference level b; counting
 * is level a, the model is level c in P3). HARD RULE: this map
 * NEVER maps to a profession or category name — it only folds
 * different spellings of the same everyday word to one shared
 * word, so the same topic counts together whatever spelling the
 * user typed. Labels themselves always come FROM the user's own
 * words (this map adds no label of its own).
 */
export const WORD_SYNONYMS: Record<string, string> = {
  dukaan: "dukan",
  khaana: "khana",
  padhaai: "padhai",
  colour: "color",
  favourite: "favorite",
  organised: "organized",
  travelling: "traveling",
  learnt: "learned",
  cheque: "check",
  grey: "gray",
  theatre: "theater",
  counsellor: "counselor",
};

/** Fold a word to its shared spelling, or leave it as-is. */
export function canonicalWord(word: string): string {
  return WORD_SYNONYMS[word] ?? word;
}

/**
 * Rules labels for one message: the message's own topic words —
 * stopwords removed, spelling variants folded to their shared
 * word — in first-appearance order, at most 5. [] when the message
 * carries no topic signal (e.g. only stopwords). No list, no
 * category: the words are the user's, not ours.
 */
export function labelsForMessage(text: string): string[] {
  if (!text || !text.trim()) return [];
  return normalizeInterestLabels(tokenize(text)).slice(0, 5);
}

/**
 * Strip generic/filler words from ONE label through the same
 * shared stopword filter the extractor uses (`labelsForMessage`),
 * and rejoin what survives. "" when nothing survives (an
 * all-filler label). This is the single shared filter for the
 * model path: `parseInferenceLabels` reaches it via
 * `labelsForMessage`, and `mergeInferredLabels` calls it
 * directly, so a model label that arrives carrying generic words
 * — or was stored before the filter grew — is cleaned at the
 * merge and never renders as a topic.
 */
export function cleanInterestLabel(label: string): string {
  return labelsForMessage(label).join(" ");
}

// ------------------------------------------------------------- ranking

/** Usage signals for one item: how often + how recently tapped. */
export interface ItemUsage {
  count: number;
  /** Epoch ms of the last tap (0 = never). */
  lastAt: number;
}

/** A dismissed item sinks below every non-dismissed one (max score 4). */
export const SCORE_DISMISS_PENALTY = 10;
/** Recency half-life-ish scale: a week-old tap scores ~0.37. */
export const SCORE_DECAY_TAU_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Recency factor: 1 when just tapped, fading toward 0 as the signal
 * ages (exponential decay); 0 when never tapped. Old signals fade so
 * the ranking follows what the user does now, not months ago.
 */
export function recencyFactor(lastAt: number, now: number): number {
  if (!lastAt || lastAt <= 0) return 0;
  const ageMs = now - lastAt;
  if (ageMs <= 0) return 1;
  return Math.exp(-ageMs / SCORE_DECAY_TAU_MS);
}

export interface ScoreItemInput {
  id: string;
  /** The item's own text — title + description. */
  text: string;
  /** Inferred labels (open vocabulary). Empty = no signal yet. */
  labels: string[];
  usage?: ItemUsage | null;
  /** Dismissed ids (P2 feeds them; default empty = no penalty). */
  dismissedIds?: readonly string[];
  /** Injectable clock (tests pin decay with fixed times). */
  now?: number;
}

/**
 * Ranking score for one chip/template/assistant:
 *   interest match + usage count + recency − dismiss penalty
 * - interest match: best token overlap over the labels (0–1).
 * - usage count: min(count, 10) / 10 * 2 (0–2, saturates — a hundred
 *   taps must not bury everything else forever).
 * - recency: 0–1, decaying with SCORE_DECAY_TAU_MS.
 * - dismiss: SCORE_DISMISS_PENALTY when dismissed (P2); a dismissed
 *   item always scores below any non-dismissed one.
 * Cold start (no labels, no usage): 0 for every item.
 */
export function scoreItem(input: ScoreItemInput): number {
  const {
    id,
    text,
    labels,
    usage,
    dismissedIds = [],
    now = Date.now(),
  } = input;
  const match =
    labels.length > 0
      ? Math.max(...labels.map((label) => matchScore(label, text)))
      : 0;
  const count = usage?.count ?? 0;
  const countScore = (Math.min(count, 10) / 10) * 2;
  const recency = recencyFactor(usage?.lastAt ?? 0, now);
  const dismiss = dismissedIds.includes(id) ? SCORE_DISMISS_PENALTY : 0;
  return match + countScore + recency - dismiss;
}

/** An item the ranker can score: stable id + its own text. */
export interface RankableItem {
  id: string;
  text: string;
}

// -------------------------------------------------------- fresh feed (v5)

/**
 * Fresh-feed boosts/penalties (sketch v5 §4). Same user, same day,
 * similar interests — but a visibly different mix each open.
 */
export const FRESH_HOT_BOOST = 0.5;
export const FRESH_HOT_WINDOW_MS = 24 * 60 * 60 * 1000;
/** An ignored item (shown, not tapped) can never outrank a fresh one. */
export const FRESH_IGNORED_PENALTY = 5;
/** Exploration picks are unseen (0 taps) or low-count (≤1) items. */
export const FRESH_EXPLORE_MAX_COUNT = 1;

/** Deterministic pseudo-random value in [0, 1) for one (seed, key). */
export function seededValue(seed: number, key: string): number {
  let h = (seed >>> 0) ^ 0x9e3779b9;
  for (let i = 0; i < key.length; i++) {
    h = Math.imul(h ^ key.charCodeAt(i), 2654435761);
    h ^= h >>> 13;
  }
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

export interface FreshRankInput<T extends RankableItem> {
  items: readonly T[];
  labels: string[];
  taps: Readonly<Record<string, ItemUsage>>;
  /** Labels with a topic hit inside the last ~24h (recency boost). */
  hotLabels?: readonly string[];
  dismissedIds?: readonly string[];
  /** Ids shown on the last render (rotation memory). */
  lastShownIds?: readonly string[];
  /** Epoch ms the last set was shown. */
  lastShownAt?: number;
  /** How many to return (home: 6; picker: all = items.length). */
  limit?: number;
  /** Session/day seed for the exploration picks. */
  seed?: number;
  /**
   * RL P2 (home slate only): the bandit ledger per arm. When
   * `banditOn` is true, the learned term replaces the hand-tuned
   * usage-count term in the score (same 0–2 scale, capped at 2.0
   * inside `banditTerm`) — match, recency, dismiss and the explore
   * interleave are unchanged. When false/absent, the score is
   * exactly today's rule score; `scoreItem` is never touched, so
   * the TemplatePicker keeps rule ranking.
   */
  banditStates?: Readonly<Record<string, BanditArmState>>;
  banditOn?: boolean;
  /** Injectable random for the Beta sample (tests pin the blend). */
  banditRandom?: () => number;
  now?: number;
}

/**
 * Deterministic per-(seed, arm) random source for the Beta sample:
 * re-renders with the same seed sample the SAME theta instead of
 * reshuffling the slate (and inflating impressions) every render
 * (audit R-RL1). A new seed (new day/session) re-samples.
 */
export function seededBanditRandom(seed: number, armId: string): () => number {
  let state = Math.floor(seededValue(seed, armId) * 4294967296) >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

/**
 * Fresh score for one item: base score + hot-topic boost − ignored
 * penalty. Ignored = shown last time and NOT tapped since (a tap
 * after the show clears it). The penalty (5) exceeds the max base
 * score (4.5), so an ignored item always sorts below every
 * non-ignored one — it cannot reappear immediately at the top.
 *
 * RL P2: with `banditOn`, the base score's usage-count term is
 * replaced by the learned `banditTerm` for this arm (same 0–2
 * scale) — the blend is `scoreItem − countScore + banditTerm`, so
 * match, recency and dismiss come from the untouched `scoreItem`
 * and only the count term is swapped. One Beta sample per arm per
 * render (here, once per item), never per comparison.
 */
export function freshScore(
  item: RankableItem,
  labels: string[],
  taps: Readonly<Record<string, ItemUsage>>,
  opts: {
    hotLabels?: readonly string[];
    dismissedIds?: readonly string[];
    lastShownIds?: readonly string[];
    lastShownAt?: number;
    banditStates?: Readonly<Record<string, BanditArmState>>;
    banditOn?: boolean;
    banditRandom?: () => number;
    seed?: number;
    now?: number;
  } = {}
): number {
  const {
    hotLabels = [],
    dismissedIds = [],
    lastShownIds = [],
    lastShownAt = 0,
    banditStates,
    banditOn = false,
    banditRandom,
    now = Date.now(),
  } = opts;
  const usage = taps[item.id] ?? null;
  const base = scoreItem({
    id: item.id,
    text: item.text,
    labels,
    usage,
    dismissedIds,
    now,
  });
  // RL P2 blend (home slate only): the learned term replaces the
  // hand-tuned usage-count term — same formula `scoreItem` uses
  // for it (`min(count, 10) / 10 * 2`), repeated here deliberately
  // so `scoreItem` itself stays untouched for the picker. Capped
  // at 2.0 inside `banditTerm`, so a zero-match arm can never win
  // on taps alone.
  const blended = banditOn
    ? base -
      (Math.min(usage?.count ?? 0, 10) / 10) * 2 +
      banditTerm(
        banditStates?.[item.id],
        now,
        banditRandom ?? seededBanditRandom(opts.seed ?? 0, item.id)
      )
    : base;
  const hot = hotLabels.some((label) => matchScore(label, item.text) > 0)
    ? FRESH_HOT_BOOST
    : 0;
  const tap = taps[item.id];
  const ignored =
    lastShownIds.includes(item.id) &&
    (!tap || tap.lastAt <= lastShownAt);
  return blended + hot - (ignored ? FRESH_IGNORED_PENALTY : 0);
}

/**
 * Fresh-feed ranking: computed FRESH on every call — never a cached
 * order. Each call mixes exploitation (top-scored, ~2/3 of the
 * slots) with exploration (unseen/low-count items, seeded order,
 * ~1/3), interleaved so the mix is visible, not top-heavy.
 *
 * - Exploitation: top `ceil(limit * 2/3)` by fresh score (6 → 4).
 * - Exploration: from the rest, unseen/low-count items that were
 *   NOT ignored, ordered by seededValue(seed, id) — deterministic
 *   per session/day seed, different across sessions.
 * - Fill: if exploration runs short, the next-best by fresh score.
 * - `limit >= items.length` (picker): the whole list in the same
 *   mixed order — no fixed sorted list.
 * - RL P2: with `banditOn`, the exploitation score blends the
 *   learned bandit term (see `freshScore`) — the home slate only;
 *   callers that omit it get exactly today's rule ranking.
 * Cold start: all fresh scores tie at 0, so exploitation keeps the
 * default order and the mix differs only by the seeded exploration
 * picks — the GENERAL neutral set, visibly varied per open.
 */
export function freshRank<T extends RankableItem>(
  input: FreshRankInput<T>
): T[] {
  const {
    items,
    labels,
    taps,
    hotLabels = [],
    dismissedIds = [],
    lastShownIds = [],
    lastShownAt = 0,
    limit = items.length,
    seed = 0,
    banditStates,
    banditOn = false,
    banditRandom,
    now = Date.now(),
  } = input;
  const take = Math.max(0, Math.min(limit, items.length));
  if (take === 0 || items.length === 0) return [];

  const opts = {
    hotLabels,
    dismissedIds,
    lastShownIds,
    lastShownAt,
    banditStates,
    banditOn,
    banditRandom,
    now,
  };
  const scored = items.map((item, index) => ({
    item,
    index,
    score: freshScore(item, labels, taps, opts),
    count: taps[item.id]?.count ?? 0,
  }));
  scored.sort((a, b) => b.score - a.score || a.index - b.index);

  const exploitCount = Math.min(take, Math.ceil((take * 2) / 3));
  const exploit = scored.slice(0, exploitCount);
  const rest = scored.slice(exploitCount);
  const ignoredIds = new Set(
    lastShownIds.filter((id) => {
      const tap = taps[id];
      return !tap || tap.lastAt <= lastShownAt;
    })
  );
  const dismissed = new Set(dismissedIds);
  const explore = rest
    .filter(
      (entry) =>
        entry.count <= FRESH_EXPLORE_MAX_COUNT &&
        !ignoredIds.has(entry.item.id) &&
        !dismissed.has(entry.item.id)
    )
    .sort(
      (a, b) =>
        seededValue(seed, a.item.id) - seededValue(seed, b.item.id)
    )
    .slice(0, take - exploitCount);
  const exploreIds = new Set(explore.map((entry) => entry.item.id));
  const fill = rest
    .filter((entry) => !exploreIds.has(entry.item.id))
    .slice(0, take - exploitCount - explore.length);

  // Merge: after every 2nd shown item, one exploration item, so the
  // mix is visible through the list (e.g. 4 top + 2 explore gives
  // top, top, explore, top, explore, top).
  const out: T[] = [];
  let ei = 0;
  for (let i = 0; i < exploit.length; i++) {
    out.push(exploit[i].item);
    if (out.length % 2 === 0 && ei < explore.length) {
      out.push(explore[ei++].item);
    }
  }
  while (ei < explore.length) out.push(explore[ei++].item);
  for (const entry of fill) out.push(entry.item);
  return out.slice(0, take);
}
