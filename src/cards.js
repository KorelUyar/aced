// Cards like Quizlet (0.7): the terms of an exam, each with its meaning, an example and the page
// in the book, in the language of the material and, where the material has two, in the second
// one too. The term lists of the learning objectives come first; the AI adds the explanations and
// the terms of each topic's theory. Everything here but `writeCards` works offline.
const crypto = require("crypto");

const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
const line = (x, max) => String(x == null ? "" : x).replace(/\s+/g, " ").trim().slice(0, max);

// ------------------------------------------------------------ the term lists of the objectives

const EN_HEAD = /^(technical terms|key terms|terms|glossary|vocabulary|key concepts)\s*:?\s*$/i;
const DE_HEAD = /^(begriffe|fachbegriffe|grundbegriffe|schlüsselbegriffe|schluesselbegriffe|wichtige begriffe)\s*:?\s*$/i;
const BULLET = /^\s*[•·▪◦‣*\-–]\s+/;

/** The bullet list under a heading line, with lines that were wrapped joined again. */
function listAfter(lines, start) {
  const items = [];
  for (let i = start + 1; i < lines.length; i++) {
    const raw = lines[i];
    const text = raw.trim();
    if (!text) continue;
    if (BULLET.test(raw)) {
      items.push(text.replace(BULLET, "").trim());
      continue;
    }
    // A line that ends with ":" is the next heading; so is a heading of the other list.
    if (/:\s*$/.test(text) || EN_HEAD.test(text) || DE_HEAD.test(text) || !items.length) break;
    const last = items[items.length - 1];
    // "Versicherun-" + "gen": a word broken at the end of the line. "Teil-/Voll…" keeps its hyphen.
    items[items.length - 1] = /[a-zäöü]-$/.test(last) && /^[a-zäöü]/.test(text) ? last.slice(0, -1) + text : `${last} ${text}`;
  }
  return items.map((x) => line(x, 160)).filter(Boolean);
}

/**
 * The term pairs of a learning-objectives text: the English list ("Technical Terms:") and the
 * German one ("Begriffe:") paired in the order they are printed. One list alone gives terms in
 * one language. A line like "Risk – Risiko" in a single list is a pair too.
 * Returns [{ de, en }] (one of the two may be empty).
 */
function termPairs(text) {
  const lines = String(text || "").split(/\r?\n/);
  let en = [];
  let de = [];
  lines.forEach((l, i) => {
    if (EN_HEAD.test(l.trim()) && !en.length) en = listAfter(lines, i);
    else if (DE_HEAD.test(l.trim()) && !de.length) de = listAfter(lines, i);
  });
  if (en.length && de.length) {
    const n = Math.min(en.length, de.length);
    // Lists of very different length are not the same list in two languages.
    if (Math.abs(en.length - de.length) <= Math.max(2, n * 0.2)) {
      const pairs = Array.from({ length: n }, (_, i) => ({ de: de[i], en: en[i] }));
      return [...pairs, ...en.slice(n).map((x) => ({ de: "", en: x })), ...de.slice(n).map((x) => ({ de: x, en: "" }))];
    }
  }
  const split = (x) => {
    const m = x.match(/^(.{2,80}?)\s+(?:–|—|=|\s-\s)\s*(.{2,80})$/);
    return m ? [m[1].trim(), m[2].trim()] : null;
  };
  if (de.length) return de.map((x) => (split(x) ? { de: split(x)[0], en: split(x)[1] } : { de: x, en: "" }));
  return en.map((x) => (split(x) ? { en: split(x)[0], de: split(x)[1] } : { en: x, de: "" }));
}

// ------------------------------------------------------------ which languages the material has

const WORDS = {
  de: ["der", "die", "das", "und", "ist", "nicht", "mit", "für", "von", "sie", "eine", "einen", "werden", "können", "bei", "auf", "versicherung", "oder", "sowie", "welche"],
  en: ["the", "and", "is", "not", "with", "for", "of", "you", "a", "an", "can", "be", "insurance", "or", "which", "as", "well", "to", "in", "by"],
};

/** How much of a text is German and how much English: { de, en } as shares of the counted words. */
function languagesOf(text) {
  const words = String(text || "").toLowerCase().match(/[a-zäöüß]+/g) || [];
  const count = (lang) => words.filter((w) => WORDS[lang].includes(w)).length;
  const de = count("de");
  const en = count("en");
  const all = de + en || 1;
  return { de: de / all, en: en / all };
}

/**
 * The languages generated content is written in: ["de", "en"] when the objectives are in German
 * and English (each task is then given in both, and either counts as an answer), else the one
 * language they have (null: let the AI follow the material).
 */
function languages(objectives) {
  const pairs = termPairs(objectives);
  if (pairs.filter((p) => p.de && p.en).length >= 3) return ["de", "en"];
  const share = languagesOf(objectives);
  if (share.de >= 0.25 && share.en >= 0.25) return ["de", "en"];
  if (share.de > 0.6) return ["de"];
  if (share.en > 0.6) return ["en"];
  return null;
}

// ------------------------------------------------------------ typed terms, typos allowed

/** Lower case, accents and umlauts folded (ä and ae both become a), punctuation and spaces out. */
function fold(text) {
  return String(text || "")
    .toLowerCase()
    .replace(/ß/g, "ss")
    .replace(/ae/g, "a")
    .replace(/oe/g, "o")
    .replace(/ue/g, "u")
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "");
}

/** Edits between two strings (insert, delete, replace, swap two neighbours), stopping above `most`. */
function distance(a, b, most = 3) {
  if (Math.abs(a.length - b.length) > most) return most + 1;
  let prev2 = null;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    let low = i;
    for (let j = 1; j <= b.length; j++) {
      let d = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (prev2 && i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d = Math.min(d, prev2[j - 2] + 1);
      row.push(d);
      low = Math.min(low, d);
    }
    if (low > most) return most + 1;
    prev2 = prev;
    prev = row;
  }
  return prev[b.length];
}

/** How many typos a word of this length may have and still count. */
const allowed = (n) => (n <= 4 ? 0 : n <= 8 ? 1 : n <= 14 ? 2 : 3);

// Endings a term may be typed without: "Vollkasko" is "Vollkaskoversicherung", "Regress" is "Regressrecht".
const ENDINGS = ["versicherung", "insurance", "system", "prinzip", "principle", "recht", "right"];

/**
 * The ways a term may be typed: as printed, without what is in brackets, the bracket alone when
 * it is a short name ("KVG"), each side of a "/" ("Teil-/Vollkaskoversicherung" is
 * "Teilkaskoversicherung" and "Vollkaskoversicherung"), and each of those without a generic ending.
 */
function variants(term) {
  const text = String(term || "").trim();
  if (!text) return [];
  const out = new Set([text]);
  const plain = text.replace(/\s*\([^)]*\)\s*/g, " ").trim();
  if (plain) out.add(plain);
  for (const m of text.matchAll(/\(([^)]+)\)/g)) if (!/\s/.test(m[1].trim()) && m[1].trim().length >= 3) out.add(m[1].trim());
  for (const base of [...out]) {
    if (!base.includes("/")) continue;
    const sides = base.split(/\s*\/\s*/).filter(Boolean);
    const last = sides[sides.length - 1];
    for (const side of sides) {
      if (/-$/.test(side)) {
        // "Motorfahrzeug-Teil-" + the end of "Vollkaskoversicherung": "Teil" + "kaskoversicherung".
        const head = side.replace(/-$/, "").split("-").pop();
        for (let k = 1; k < last.length - 3; k++) out.add(head + last.slice(k));
      } else out.add(side);
    }
    // "Partial / comprehensive motor vehicle insurance": the words after the last side belong to every side.
    const words = last.split(/\s+/);
    if (words.length > 1) for (const side of sides.slice(0, -1)) if (!/\s/.test(side)) out.add([side, ...words.slice(1)].join(" "));
  }
  for (const v of [...out]) {
    const f = v.toLowerCase();
    for (const end of ENDINGS) if (f.endsWith(end) && f.length - end.length >= 4) out.add(v.slice(0, v.length - end.length).replace(/[-\s]+$/, ""));
  }
  return [...out].filter((v) => fold(v).length >= 2);
}

/**
 * Does `typed` name one of `terms` (a card's term in either language)? Small typos count.
 * Returns { right, exact, term }: `term` the one it was taken for.
 */
function matchTerm(typed, terms) {
  const t = fold(typed);
  if (!t) return { right: false, exact: false, term: "" };
  let best = null;
  for (const term of terms.filter(Boolean)) {
    for (const v of variants(term)) {
      const f = fold(v);
      if (f === t) return { right: true, exact: true, term };
      // The bare short end of a long term ("ver") is no answer: the typed text must be most of it.
      const d = distance(t, f, 3);
      if (d <= allowed(f.length) && (!best || d < best.d)) best = { d, term };
    }
  }
  return best ? { right: true, exact: false, term: best.term } : { right: false, exact: false, term: "" };
}

// ------------------------------------------------------------ the deck

const cardId = (term, term2) => "c" + crypto.createHash("sha1").update(fold(term) + "|" + fold(term2)).digest("hex").slice(0, 10);

/**
 * The deck from the objectives alone, without the AI: one card per term pair. `main`: the
 * language that comes first ("de" when the objectives have German and English).
 */
function localDeck(objectives) {
  const pairs = termPairs(objectives);
  const main = pairs.some((p) => p.de) ? "de" : "en";
  const other = main === "de" ? "en" : "de";
  return pairs.map((p) => {
    const term = p[main] || p[other];
    const term2 = p[main] ? p[other] : "";
    return { id: cardId(term, term2), term, term2, def: "", def2: "", ex: "", ex2: "", topicId: null, material: null, page: null, from: "objectives" };
  });
}

const CARD_FIELDS = ["id", "term", "term2", "def", "def2", "ex", "ex2", "topicId", "material", "page", "from"];

/** A card made safe: strings cut to size, the rest checked. `topicIds` and `ids` (materials): what may be pointed to. */
function cleanCard(c, topicIds, ids) {
  if (!c || typeof c !== "object") return null;
  const term = line(c.term, 160);
  if (!term) return null;
  const term2 = line(c.term2, 160);
  return {
    id: typeof c.id === "string" && /^c[0-9a-f]{10}$/.test(c.id) ? c.id : cardId(term, term2),
    term,
    term2,
    def: line(c.def, 700),
    def2: line(c.def2, 700),
    ex: line(c.ex, 700),
    ex2: line(c.ex2, 700),
    topicId: topicIds.has(c.topicId) ? c.topicId : null,
    material: ids.has(c.material) ? c.material : null,
    page: ids.has(c.material) && Number.isInteger(c.page) && c.page >= 1 && c.page <= 100000 ? c.page : null,
    from: c.from === "theory" ? "theory" : "objectives",
  };
}

/**
 * The deck after the AI wrote its part: the cards of the objectives keep their place and get
 * their explanation; the terms of the theory follow, without doubles.
 */
function mergeDeck(local, written) {
  const key = (c) => fold(c.term);
  const key2 = (c) => fold(c.term2);
  const out = local.map((c) => ({ ...c }));
  for (const w of written) {
    const at = out.findIndex((c) => (key(c) && key(c) === key(w)) || (key2(c) && key2(c) === key2(w)) || (key(c) && key(c) === key2(w)));
    if (at >= 0) {
      const c = out[at];
      out[at] = { ...c, term2: c.term2 || w.term2, def: w.def || c.def, def2: w.def2 || c.def2, ex: w.ex || c.ex, ex2: w.ex2 || c.ex2, topicId: c.topicId || w.topicId, material: c.material || w.material, page: c.page || w.page };
    } else out.push({ ...w, id: cardId(w.term, w.term2), from: "theory" });
  }
  // The same id twice (two spellings of one term): the first stays.
  const seen = new Set();
  return out.filter((c) => (seen.has(c.id) ? false : seen.add(c.id)));
}

// ------------------------------------------------------------ learning: what comes next

/** Cards that need it most first: never seen, then the ones in the lowest box, then the ones seen longest ago. */
function order(cards, progress = {}) {
  const p = (c) => progress[c.id] || { box: -1, last: "" };
  return [...cards].sort((a, b) => p(a).box - p(b).box || String(p(a).last).localeCompare(String(p(b).last)));
}

/** A new round of "Learn" over these cards. */
function startRound(ids) {
  return { ids: [...ids], queue: ids.map((id) => ({ id, pass: 1 })), known: [], missed: {}, streak: 0 };
}

/**
 * "Know it" or "again" for the card in front. A card that was missed goes to the end of the
 * queue and comes back in the same round, until every card sits. Returns the next state.
 */
function answerRound(state, knew) {
  if (!state.queue.length) return state;
  const [now, ...rest] = state.queue;
  if (knew) return { ...state, queue: rest, known: [...state.known, now.id], streak: state.streak + 1 };
  return { ...state, queue: [...rest, { id: now.id, pass: now.pass + 1 }], missed: { ...state.missed, [now.id]: (state.missed[now.id] || 0) + 1 }, streak: 0 };
}

/** The round number shown ("Round 2"): how often the card in front has come up in this round. */
const roundOf = (state) => (state.queue.length ? state.queue[0].pass : Math.max(1, ...Object.values(state.missed).map((n) => n + 1)));

/** A saved round from the data file or the window, checked: only cards of the deck, numbers in range. */
function cleanRound(r, deckIds) {
  if (!r || typeof r !== "object" || !Array.isArray(r.ids) || !Array.isArray(r.queue)) return null;
  const has = (id) => typeof id === "string" && deckIds.has(id);
  const ids = [...new Set(r.ids.filter(has))].slice(0, 2000);
  const inRound = new Set(ids);
  const queue = r.queue.filter((x) => x && inRound.has(x.id)).slice(0, 4000).map((x) => ({ id: x.id, pass: clamp(Number.isInteger(x.pass) ? x.pass : 1, 1, 999) }));
  const known = [...new Set((Array.isArray(r.known) ? r.known : []).filter((id) => inRound.has(id)))];
  const missed = Object.fromEntries(Object.entries(r.missed && typeof r.missed === "object" ? r.missed : {}).filter(([id, n]) => inRound.has(id) && Number.isInteger(n)).map(([id, n]) => [id, clamp(n, 0, 999)]));
  if (!ids.length) return null;
  return { ids, queue, known, missed, streak: clamp(Number.isInteger(r.streak) ? r.streak : 0, 0, 100000), topic: typeof r.topic === "string" ? r.topic.slice(0, 80) : null };
}

/** What one answer does to a card's progress: { box 0..5, right, wrong, last }. */
function progressAfter(p, knew, today) {
  const was = p || { box: -1, right: 0, wrong: 0, last: "" };
  return { box: knew ? clamp(was.box + 1, 0, 5) : 0, right: was.right + (knew ? 1 : 0), wrong: was.wrong + (knew ? 0 : 1), last: today };
}

// ------------------------------------------------------------ the AI writes the explanations

const P = {
  str: { type: "string" },
  int: { type: "integer" },
};
const obj = (properties) => ({ type: "object", properties, required: Object.keys(properties), additionalProperties: false });
const CARDS = obj({
  cards: { type: "array", items: obj({ term: P.str, term2: P.str, def: P.str, def2: P.str, ex: P.str, ex2: P.str, topic: P.int, book: P.int, page: P.int }) },
});

function cardsTask({ pairs, topics, langs }) {
  const two = langs && langs.length === 2;
  const lang = (code) => (code === "de" ? "German" : "English");
  const listed = pairs.map((c, i) => `${i + 1}. ${c.term}${c.term2 ? ` | ${c.term2}` : ""}`).join("\n");
  return `Task: flash cards for the student's exam.
The topics of the exam (number: title):
${topics.map((t, i) => `${i}: ${t}`).join("\n")}
${pairs.length ? `The learning objectives list these terms${two ? ` (${lang(langs[0])} | ${lang(langs[1])})` : ""}:\n${listed}\n` : ""}
Write one card per listed term, in the order listed, with "term" and "term2" exactly as listed. Then, for each topic, up to 6 more terms that its theory in the material explains and that are not listed.
- "term": the term${two ? ` in ${lang(langs[0])}` : " in the language of the material"}. "term2": ${two ? `the same term in ${lang(langs[1])}, as the material or the list names it` : "empty"}.
- "def": what it means, in one or two short sentences, the way the book explains it${two ? `, in ${lang(langs[0])}` : ""}. "def2": ${two ? `the same in ${lang(langs[1])}` : "empty"}. Never use the term itself in its explanation.
- "ex": one short concrete example from everyday life${two ? `, in ${lang(langs[0])}` : ""}. "ex2": ${two ? `the same example in ${lang(langs[1])}` : "empty"}.
- "topic": the number of the topic it belongs to. "book" and "page": where the material explains it (from a page marker); 0 when it does not.
Use the material; add nothing it contradicts.`;
}

/**
 * The deck with the AI's explanations, from the objectives and each topic's theory: one request.
 * `engine` gives the material helpers; returns the merged deck.
 */
async function writeCards(exam, { engine, ai, SYSTEM, limit = 90000 }, { onUsage, onKey, signal } = {}) {
  const { gather, topicPages, pagesBlock, material } = engine.internals;
  const g = gather(exam);
  const topics = exam.strategy ? exam.strategy.topics : [];
  const local = localDeck(g.objectives);
  const langs = languages(g.objectives);
  const selection = topics.length ? topicPages(exam, topics, g.sources, [], limit) : new Map();
  const raw = await ai.ask(
    {
      name: "cards",
      system: SYSTEM,
      material: material(g.objectives, pagesBlock(g.sources, selection)),
      prompt: cardsTask({ pairs: local, topics: topics.map((t) => t.title), langs }),
      schema: CARDS,
      maxTokens: 32000,
      effort: "low",
      cache: true,
      usable: (v) => (v.cards.length ? "" : "no cards"),
    },
    { signal, onUsage, onKey },
  );
  const bySource = new Map(g.sources.map((s) => [s.n, s]));
  const topicIds = new Set(topics.map((t) => t.id));
  const ids = new Set(exam.materials.map((m) => m.id));
  const written = raw.cards
    .map((c) => {
      const s = bySource.get(c.book);
      const shown = s && (selection.get(c.book) || []).includes(c.page);
      const topic = topics[c.topic];
      return cleanCard({ ...c, topicId: topic ? topic.id : null, material: shown ? s.m.id : null, page: shown ? c.page : null, from: "theory" }, topicIds, ids);
    })
    .filter(Boolean)
    .slice(0, 300);
  return mergeDeck(local, written);
}

module.exports = {
  termPairs,
  languagesOf,
  languages,
  fold,
  distance,
  variants,
  matchTerm,
  cardId,
  localDeck,
  cleanCard,
  mergeDeck,
  order,
  startRound,
  answerRound,
  roundOf,
  cleanRound,
  progressAfter,
  CARDS,
  CARD_FIELDS,
  cardsTask,
  writeCards,
};
