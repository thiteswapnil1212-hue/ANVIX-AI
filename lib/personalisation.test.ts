import test from "node:test";
import assert from "node:assert/strict";

import {
  canonicalWord,
  cleanInterestLabel,
  daySeedMs,
  dedupeSubsumedLabels,
  extractInterestLabels,
  freshRank,
  freshScore,
  labelsForMessage,
  matchScore,
  normalizeInterestLabel,
  normalizeInterestLabels,
  rankItems,
  scoreItem,
} from "./personalisation.ts";
import { PROMPT_TEMPLATES } from "./prompt-templates.ts";
import { STARTER_ASSISTANTS } from "./assistants.ts";

// Fixtures use everyday non-profession topics (gardening, cricket)
// on purpose: labels come from the user's own words, so the tests
// must prove the machinery works for ANY topic, not one audience.

test("no template prompt or assistant instruction assumes second-year", () => {
  assert.equal(PROMPT_TEMPLATES.length, 18);
  for (const template of PROMPT_TEMPLATES) {
    assert.ok(
      !template.prompt.includes("second-year"),
      `${template.id} prompt still assumes second-year`
    );
  }
  for (const starter of STARTER_ASSISTANTS) {
    assert.ok(
      !starter.instructions.includes("second-year"),
      `${starter.name} instructions still assume second-year`
    );
  }
});

test("normalizeInterestLabel trims, lowercases and collapses whitespace", () => {
  assert.equal(normalizeInterestLabel("  Rose   Garden "), "rose garden");
  assert.equal(normalizeInterestLabel("CRICKET"), "cricket");
  assert.equal(normalizeInterestLabel("   "), "");
});

test("normalizeInterestLabels dedupes and drops blanks, keeping order", () => {
  assert.deepEqual(
    normalizeInterestLabels([
      "Cricket",
      " cricket ",
      "Gardening",
      "gardening",
      "  ",
      "",
    ]),
    ["cricket", "gardening"]
  );
  assert.deepEqual(normalizeInterestLabels([]), []);
});

test("extractInterestLabels returns the most frequent topic first", () => {
  const labels = extractInterestLabels([
    "Who won the cricket match yesterday",
    "cricket bat recommendations for beginners",
    "My cricket team plays on Sunday",
  ]);
  assert.equal(labels[0], "cricket");
  assert.ok(labels.length <= 5);
});

test("extractInterestLabels works for any everyday topic", () => {
  const labels = extractInterestLabels([
    "I love cooking biryani",
    "biryani recipe for dinner",
    "best biryani in pune",
  ]);
  assert.equal(labels[0], "biryani");
});

test("extractInterestLabels folds spelling variants together", () => {
  const labels = extractInterestLabels([
    "My dukaan is closed today",
    "I will open my dukan tomorrow",
  ]);
  assert.equal(labels[0], "dukan");
});

test("extractInterestLabels returns [] when there is no topic signal", () => {
  assert.deepEqual(extractInterestLabels([]), []);
  assert.deepEqual(extractInterestLabels([""]), []);
  assert.deepEqual(extractInterestLabels(["what is this", "how are you"]), []);
});

// ------------------------------------------------------- F5: Hindi verb forms

// Regression: the user's own tulsi message once produced the dynamic
// chip "More on lagaye" — "lagaye" survived as a top-frequency word.
// The verb must never become a label; the topic ("tulsi") must.
test("extractInterestLabels never returns 'lagaye' for the tulsi message (F5)", () => {
  const tulsi = "ghar me tulsi ka paudha kaise lagaye, simple steps me batao";
  const labels = extractInterestLabels([tulsi, tulsi, tulsi]);
  assert.ok(!labels.includes("lagaye"), `lagaye leaked: ${labels}`);
  assert.ok(labels.includes("tulsi"), `tulsi lost: ${labels}`);
  assert.deepEqual(labelsForMessage(tulsi), [
    "ghar",
    "tulsi",
    "paudha",
    "simple",
    "steps",
  ]);
});

// Every verb form added in F5, asserted one by one: none may ever
// surface as a label. Keep this list in sync with the F5 block in
// STOPWORDS (lib/personalisation.ts). P2-1: eight forms left the
// list — "gaya", "gaye", "aaya", "khol", "liya", "diya", "lana",
// "hota" double as real topic words (Bodh Gaya, diya the lamp,
// khol the drum) and are pinned as labels in the P2-1 test below.
const F5_VERB_FORMS = [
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
];

test("labelsForMessage never returns any added Hindi verb form (F5)", () => {
  assert.equal(F5_VERB_FORMS.length, 129);
  for (const form of F5_VERB_FORMS) {
    const labels = labelsForMessage(`tulsi ${form} karo`);
    assert.ok(
      !labels.includes(form),
      `"${form}" leaked as a label: ${labels}`
    );
    assert.ok(
      labels.includes("tulsi"),
      `tulsi lost for "${form}": ${labels}`
    );
  }
});

// ------------------------------------------------------- P2-1: verb-stem collisions

// The F5 verb list over-filtered real topic words that double as
// verb stems: "gaya" (Bodh Gaya), "diya" (the lamp / a name),
// "khol" (the drum), and the weaker "lana", "liya", "aaya",
// "hota", "gaye". Same collision class as the documented
// sun/aata/jati exclusions — the topic must survive.
test("excluded verb stems survive as labels (P2-1)", () => {
  // Fixture from the audit: "Bodh Gaya" yields "gaya" as a label.
  assert.deepEqual(labelsForMessage("Bodh Gaya trip plan"), [
    "bodh",
    "gaya",
    "trip",
    "plan",
  ]);
  assert.ok(
    extractInterestLabels(["Bodh Gaya", "Bodh Gaya trip", "Gaya visit"]).includes("gaya"),
    "gaya must be extractable from Bodh Gaya chats"
  );
  assert.deepEqual(labelsForMessage("diya decoration ideas"), [
    "diya",
    "decoration",
    "ideas",
  ]);
  assert.deepEqual(labelsForMessage("khol drum lessons"), [
    "khol",
    "drum",
    "lessons",
  ]);
  for (const word of ["lana", "liya", "aaya", "hota", "gaye"]) {
    assert.ok(
      labelsForMessage(`tulsi ${word} karo`).includes(word),
      `"${word}" must survive as a label`
    );
  }
});

test("labelsForMessage returns the message's own words", () => {
  assert.deepEqual(labelsForMessage("How do I grow tomatoes in pots"), [
    "grow",
    "tomatoes",
    "pots",
  ]);
  assert.deepEqual(labelsForMessage("how are you"), []);
  assert.deepEqual(labelsForMessage(""), []);
});

// ------------------------------------------------------- Q2-5: generic English words

// Regression: the QA panel showed "qa2", "check", "fast", "one",
// "reply" as topics from the test prompt "QA2 fast check: what
// is 17 + 25? Reply in one short sentence". The number word, the
// reply verb, the filler verb and the meta noun must never become
// labels; the only surviving token is "fast" — kept on purpose
// (it means fasting too; see the pin below), not a leak.
test("extractInterestLabels never returns 'one'/'reply'/'check' for the QA prompt (Q2-5)", () => {
  const qa = "QA2 fast check: what is 17 + 25? Reply in one short sentence";
  const labels = extractInterestLabels([qa, qa, qa]);
  for (const word of ["one", "reply", "check", "qa2", "sentence", "short"]) {
    assert.ok(!labels.includes(word), `"${word}" leaked: ${labels}`);
  }
  assert.deepEqual(labels, ["fast"]);
});

// Every generic word added in Q2-5, asserted one by one: none may
// ever surface as a label. Keep this list in sync with the
// generic-English block in STOPWORDS (lib/personalisation.ts).
// Deliberately absent here, pinned as content words elsewhere:
// "fast" (fasting), "show", "go", "simple", "new", "best",
// "complete", "guide", "basics", "tips".
const Q2_5_GENERIC_WORDS = [
  "one", "two", "three", "four", "five", "six", "seven", "eight",
  "nine", "ten",
  "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen",
  "seventeen", "eighteen", "nineteen", "twenty",
  "zero", "first", "second", "third", "fourth", "fifth", "sixth",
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
  "short", "long", "easy", "quick", "brief", "detailed",
  "general", "basic", "full",
  "good", "great", "nice", "important", "different",
  "possible", "sure", "fine", "ok", "okay",
  "little", "small", "big", "large", "many", "much", "few",
  "question", "questions", "sentence", "sentences",
  "word", "words", "example", "examples",
  "thing", "things", "stuff", "way", "ways",
];

test("labelsForMessage never returns any added generic English word (Q2-5)", () => {
  assert.equal(Q2_5_GENERIC_WORDS.length, 164);
  for (const word of Q2_5_GENERIC_WORDS) {
    const labels = labelsForMessage(`cricket ${word} biryani`);
    assert.ok(
      !labels.includes(word),
      `"${word}" leaked as a label: ${labels}`
    );
    assert.ok(
      labels.includes("cricket") && labels.includes("biryani"),
      `real topics lost for "${word}": ${labels}`
    );
  }
});

// "fast" is kept on purpose: it means fasting as well as quick,
// and the same collision rule as F5/P2-1 says to keep the word
// when in doubt. The QA prompt's surviving "fast" is that keep,
// not a leak.
test("'fast' survives as a label — it means fasting too (Q2-5)", () => {
  assert.ok(
    labelsForMessage("I keep a fast on Mondays").includes("fast"),
    `"fast" must survive as a label`
  );
});

// Short code-like tokens (a 1–3 letter run + digits) are test /
// session / version codes, not topics. Longer mixed tokens are
// real words and survive.
test("short code-like tokens never become labels (Q2-5)", () => {
  assert.deepEqual(labelsForMessage("QA2 fast check"), ["fast"]);
  assert.ok(
    labelsForMessage("python3 tips for beginners").includes("python3"),
    `"python3" must survive as a label`
  );
  assert.ok(
    labelsForMessage("covid19 news updates").includes("covid19"),
    `"covid19" must survive as a label`
  );
});

test("cleanInterestLabel strips filler words from one label, or empties it (Q2-5)", () => {
  assert.equal(cleanInterestLabel("one reply"), "");
  assert.equal(cleanInterestLabel("fast check"), "fast");
  assert.equal(cleanInterestLabel("cricket"), "cricket");
  assert.equal(cleanInterestLabel("Gardening Tips"), "gardening tips");
  assert.equal(cleanInterestLabel("  "), "");
});

test("cleanInterestLabel drops a bare 'break' (A4 item 11)", () => {
  // "take a break" is all filler — no topic. The noun sense is
  // covered by the adjacent word, so it survives there.
  assert.equal(cleanInterestLabel("take a break"), "");
  assert.equal(cleanInterestLabel("coffee break"), "coffee");
  assert.equal(cleanInterestLabel("spring break plans"), "spring plans");
});

test("dedupeSubsumedLabels drops a label its longer label already names (A4 item 11)", () => {
  assert.deepEqual(
    dedupeSubsumedLabels(["cycles", "pomodoro cycles", "cricket"]),
    ["pomodoro cycles", "cricket"]
  );
  assert.deepEqual(
    dedupeSubsumedLabels(["france", "capital france"]),
    ["capital france"]
  );
  // Same-length word permutations subsume each other — neither is
  // dropped, so the topic is never lost entirely.
  assert.deepEqual(dedupeSubsumedLabels(["a b", "b a"]), ["a b", "b a"]);
  assert.deepEqual(dedupeSubsumedLabels([]), []);
});

test("daySeedMs is stable within a day and changes the next day (A4 item 13)", () => {
  const morning = new Date(2026, 11, 5, 9, 30).getTime();
  const evening = new Date(2026, 11, 5, 23, 45).getTime();
  const nextMorning = new Date(2026, 11, 6, 9, 30).getTime();
  assert.equal(daySeedMs(morning), daySeedMs(evening));
  assert.notEqual(daySeedMs(morning), daySeedMs(nextMorning));
});

test("labelsForMessage folds spelling variants to one shared word", () => {
  assert.equal(canonicalWord("dukaan"), "dukan");
  assert.equal(canonicalWord("cricket"), "cricket");
  assert.deepEqual(
    labelsForMessage("My dukaan needs a new colour scheme"),
    ["dukan", "needs", "new", "color", "scheme"]
  );
});

test("matchScore ranks an exact topic match above an unrelated one", () => {
  const cricketItem = "Cricket match highlights and scores";
  const gardenItem = "Rose garden watering guide";
  assert.ok(
    matchScore("cricket", cricketItem) > matchScore("cricket", gardenItem)
  );
  assert.equal(matchScore("cricket", cricketItem), 1);
  assert.equal(matchScore("cricket", gardenItem), 0);
});

test("matchScore scores multi-word labels by token overlap", () => {
  assert.equal(
    matchScore("rose garden", "Rose garden watering guide"),
    1
  );
  assert.equal(matchScore("rose garden", "Cricket match highlights"), 0);
  assert.equal(matchScore("tomato plants", "Tomato harvest tips"), 0.5);
  assert.equal(matchScore("", "anything at all"), 0);
});

const NOW = 1_800_000_000_000;
const DAY_MS = 24 * 60 * 60 * 1000;

test("scoreItem ranks a much-tapped item above an untapped one", () => {
  const text = "Cricket match highlights and scores";
  const tapped = scoreItem({
    id: "a",
    text,
    labels: ["cricket"],
    usage: { count: 10, lastAt: NOW },
    now: NOW,
  });
  const untapped = scoreItem({
    id: "a",
    text,
    labels: ["cricket"],
    usage: null,
    now: NOW,
  });
  assert.ok(tapped > untapped);
});

test("scoreItem decays an old signal below a recent one", () => {
  const text = "Rose garden watering guide";
  const recent = scoreItem({
    id: "b",
    text,
    labels: ["rose"],
    usage: { count: 1, lastAt: NOW },
    now: NOW,
  });
  const old = scoreItem({
    id: "b",
    text,
    labels: ["rose"],
    usage: { count: 1, lastAt: NOW - 60 * DAY_MS },
    now: NOW,
  });
  assert.ok(recent > old);
});

test("scoreItem sinks a dismissed item below an untapped one", () => {
  const dismissed = scoreItem({
    id: "a",
    text: "Cricket match highlights and scores",
    labels: ["cricket"],
    usage: { count: 10, lastAt: NOW },
    dismissedIds: ["a"],
    now: NOW,
  });
  const plain = scoreItem({
    id: "b",
    text: "Tomato harvest tips",
    labels: [],
    usage: null,
    now: NOW,
  });
  assert.ok(dismissed < plain);
});

test("rankItems keeps default order on cold start", () => {
  const items = [
    { id: "a", text: "Cricket match highlights" },
    { id: "b", text: "Rose garden watering guide" },
    { id: "c", text: "Tomato harvest tips" },
  ];
  assert.deepEqual(
    rankItems(items, [], {}).map((item) => item.id),
    ["a", "b", "c"]
  );
});

test("rankItems lifts a tapped item above an untapped match", () => {
  const items = [
    { id: "a", text: "Cricket match highlights" },
    { id: "b", text: "Rose garden watering guide" },
    { id: "c", text: "Tomato harvest tips" },
  ];
  const ranked = rankItems(items, ["cricket"], {
    b: { count: 5, lastAt: NOW },
  }, [], NOW);
  assert.deepEqual(
    ranked.map((item) => item.id),
    ["b", "a", "c"]
  );
});

// ---------------------------------------------------------- fresh feed (v5)

const FEED_ITEMS = [
  { id: "a", text: "Cricket match highlights" },
  { id: "b", text: "Rose garden watering guide" },
  { id: "c", text: "Tomato harvest tips" },
  { id: "d", text: "Biryani recipe for dinner" },
  { id: "e", text: "Cricket bat buying guide" },
  { id: "f", text: "Herb garden for beginners" },
  { id: "g", text: "Mango pickle recipe" },
  { id: "h", text: "Football match scores" },
];

test("freshRank mixes top-scored items with unseen exploration picks", () => {
  const ranked = freshRank({
    items: FEED_ITEMS,
    labels: [],
    taps: {
      a: { count: 5, lastAt: NOW },
      b: { count: 5, lastAt: NOW },
      c: { count: 5, lastAt: NOW },
      d: { count: 5, lastAt: NOW },
    },
    limit: 6,
    seed: 7,
    now: NOW,
  });
  const ids = ranked.map((item) => item.id);
  assert.equal(ids.length, 6);
  // The four much-tapped items stay in the set…
  for (const id of ["a", "b", "c", "d"]) assert.ok(ids.includes(id));
  // …but the mix interleaves unseen exploration picks among them.
  assert.ok(["e", "f", "g", "h"].includes(ids[2]));
  assert.ok(["e", "f", "g", "h"].includes(ids[4]));
});

test("freshRank differs across seeds with the same signals", () => {
  const first = freshRank({
    items: FEED_ITEMS,
    labels: [],
    taps: {},
    limit: 6,
    seed: 1,
    now: NOW,
  });
  const second = freshRank({
    items: FEED_ITEMS,
    labels: [],
    taps: {},
    limit: 6,
    seed: 2,
    now: NOW,
  });
  assert.notDeepEqual(
    first.map((item) => item.id),
    second.map((item) => item.id)
  );
});

test("freshRank rotation: a shown set does not repeat identically", () => {
  const first = freshRank({
    items: FEED_ITEMS,
    labels: [],
    taps: {},
    limit: 6,
    seed: 7,
    now: NOW,
  });
  const firstIds = first.map((item) => item.id);
  const second = freshRank({
    items: FEED_ITEMS,
    labels: [],
    taps: {},
    lastShownIds: firstIds,
    lastShownAt: NOW,
    limit: 6,
    seed: 7,
    now: NOW,
  });
  const secondIds = second.map((item) => item.id);
  assert.notDeepEqual(secondIds, firstIds);
  // The previously shown-but-untapped items are demoted: the
  // never-shown items lead the next render instead.
  const neverShown = FEED_ITEMS.map((item) => item.id).filter(
    (id) => !firstIds.includes(id)
  );
  assert.deepEqual(secondIds.slice(0, neverShown.length), neverShown);
});

test("freshScore demotes a shown-without-tap item, not a tapped one", () => {
  const ignored = freshScore(
    { id: "a", text: "Cricket match highlights" },
    [],
    {},
    { lastShownIds: ["a"], lastShownAt: NOW, now: NOW }
  );
  assert.ok(ignored < 0);
  const tappedAfterShow = freshScore(
    { id: "a", text: "Cricket match highlights" },
    [],
    { a: { count: 1, lastAt: NOW + 1000 } },
    { lastShownIds: ["a"], lastShownAt: NOW, now: NOW }
  );
  assert.ok(tappedAfterShow > 0);
});

test("freshRank recency boost lifts a last-24h topic above an older one", () => {
  const items = [
    { id: "b", text: "Rose garden watering guide" },
    { id: "a", text: "Cricket match highlights" },
  ];
  const withoutBoost = freshRank({
    items,
    labels: ["cricket", "rose"],
    taps: {},
    limit: 2,
    now: NOW,
  });
  // No hot labels: equal match scores keep the input order.
  assert.deepEqual(
    withoutBoost.map((item) => item.id),
    ["b", "a"]
  );
  const withBoost = freshRank({
    items,
    labels: ["cricket", "rose"],
    taps: {},
    hotLabels: ["cricket"],
    limit: 2,
    now: NOW,
  });
  assert.deepEqual(
    withBoost.map((item) => item.id),
    ["a", "b"]
  );
});

// ------------------------------------------------- RL P2 bandit blend

// A fixed near-1 random source pins the Beta sampler deterministically:
// a fresh arm samples its uniform prior at exactly 1.0, a heavily
// tapped arm at ~1.99, a heavily dismissed arm at ~0.01 (probed
// against sampleBeta — if the sampler changes, these pins must be
// re-probed, not silently loosened).
const BANDIT_FIXED_RANDOM = () => 0.999999;

test("bandit term is capped at 2.0, even for a massively tapped arm (RL P2)", () => {
  const capped = freshScore(
    { id: "a", text: "Cricket match highlights" },
    [],
    {},
    {
      banditStates: {
        a: { successes: 1000, failures: 0, updatedAt: NOW },
      },
      banditOn: true,
      banditRandom: BANDIT_FIXED_RANDOM,
      now: NOW,
    }
  );
  assert.ok(capped <= 2.0, `bandit term must never exceed 2.0, got ${capped}`);
  assert.ok(capped > 1.9, `a 1000-success arm must sample near the cap, got ${capped}`);
  // A fresh arm (no state) samples the uniform prior at exactly 1.0.
  const fresh = freshScore(
    { id: "a", text: "Cricket match highlights" },
    [],
    {},
    { banditOn: true, banditRandom: BANDIT_FIXED_RANDOM, now: NOW }
  );
  assert.ok(Math.abs(fresh - 1) < 1e-9, `fresh arm must score 1.0, got ${fresh}`);
});

test("a zero-match arm cannot win on taps alone (RL P2)", () => {
  const items = [
    { id: "a", text: "Cricket match highlights" },
    { id: "b", text: "Rose garden watering guide" },
  ];
  // "b" has 1000 decayed successes; "a" has a full label match and
  // no bandit state (uniform prior, samples 1.0). The cap (2.0) is
  // what keeps the tapped-but-irrelevant arm below the matched one.
  const ranked = freshRank({
    items,
    labels: ["cricket"],
    taps: {},
    banditStates: {
      b: { successes: 1000, failures: 0, updatedAt: NOW },
    },
    banditOn: true,
    banditRandom: BANDIT_FIXED_RANDOM,
    limit: 2,
    now: NOW,
  });
  assert.deepEqual(
    ranked.map((item) => item.id),
    ["a", "b"]
  );
});

test("bandit off is identical to rule ranking (RL P2 gate off)", () => {
  const input = {
    items: FEED_ITEMS,
    labels: ["cricket"],
    taps: {
      a: { count: 5, lastAt: NOW },
      b: { count: 5, lastAt: NOW },
    },
    limit: 6,
    seed: 7,
    now: NOW,
  };
  const rules = freshRank(input);
  const states = {
    a: { successes: 100, failures: 0, updatedAt: NOW },
    b: { successes: 0, failures: 100, updatedAt: NOW },
  };
  // States present but the switch off: the order must not move.
  const off = freshRank({
    ...input,
    banditStates: states,
    banditOn: false,
    banditRandom: BANDIT_FIXED_RANDOM,
  });
  assert.deepEqual(
    off.map((item) => item.id),
    rules.map((item) => item.id)
  );
});

test("bandit on can overrule the count term when the ledger disagrees (RL P2)", () => {
  const items = [
    { id: "a", text: "Cricket match highlights" },
    { id: "b", text: "Rose garden watering guide" },
  ];
  // "a" has 10 taps (rule count term 2.0 + recency 1.0 = 3.0) but a
  // failure-heavy ledger (term ~0.01); "b" was never tapped but has
  // a success-heavy ledger (term ~1.99). Rules rank "a" first; the
  // bandit ranks "b" first — the switch actually switches.
  const common = {
    items,
    labels: [],
    taps: { a: { count: 10, lastAt: NOW } },
    banditStates: {
      a: { successes: 0, failures: 100, updatedAt: NOW },
      b: { successes: 100, failures: 0, updatedAt: NOW },
    },
    banditRandom: BANDIT_FIXED_RANDOM,
    limit: 2,
    now: NOW,
  };
  assert.deepEqual(
    freshRank({ ...common, banditOn: false }).map((item) => item.id),
    ["a", "b"]
  );
  assert.deepEqual(
    freshRank({ ...common, banditOn: true }).map((item) => item.id),
    ["b", "a"]
  );
});

test("scoreItem itself is untouched: the rule count term still applies (RL P2)", () => {
  // The picker path calls scoreItem directly — it must keep the
  // hand-tuned count term (10 taps = 2.0) exactly as before; only
  // the home-slate freshRank swaps it for the bandit term.
  assert.equal(
    scoreItem({
      id: "a",
      text: "Cricket match highlights",
      labels: ["cricket"],
      usage: { count: 10, lastAt: NOW },
      now: NOW,
    }),
    4
  );
});
