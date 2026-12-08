// 0.8: the learning path. A course, as a hand-made reference trainer showed it: rounds of small
// steps where almost every step is a question
// and the theory comes after the answer ("why"), a mock exam with points and a grade, and a
// one-page cheat sheet («Spick»). The person's own AI writes it from their material; this file
// checks every part of what comes back (types, indices, placeholders, lengths), drops what is
// broken, and keeps a source (material + page) per step where the model named one it was shown.
//
// Step types (the shape the player uses, the same as the reference trainer's content.js):
//   mc     { q, opts, a, why }                       one answer
//   multi  { q, opts, a: [..], why }                 several right
//   match  { q, opts?, items: [{ s, a, opts? }], why }  every row: pick one option
//   pairs  { q, pairs: [[left, right], ..], why }    tap left, then right
//   order  { q, items: [right order], why }          tap in order
//   gap    { q, text with {0}.., words, extra, why } fill the gaps
//   hunt   { q, sents: [{ s, bad?, fix? }], why }    tap the false sentences
//   recall { q, seconds, items: [{ name, keys }], why }  type from memory against a clock
//   write  { q, rubric, model, why? }                write, then mark yourself against a strict list
//   card   { title, body }                           a short memory aid (only where it is worth it)
// Every step may carry lz (a learning objective id), points (mock exam) and src { material, page }.
// 0.8.1: a round may open with intro { minutes 1–3, title, body }: a short explanation of
// everything its questions test, read before the first question (the reference trainer's
// «Kurz erklärt»). A course without intros (made by 0.8.0) plays as before.
// Rich fields (why, model, card body, intro body, the cheat sheet) are safe HTML from a short
// allowlist; every other field is plain text that the player escapes.

const TYPES = ["mc", "multi", "match", "pairs", "order", "gap", "hunt", "recall", "write", "card"];
const MAX = { q: 600, opt: 300, item: 400, why: 1500, model: 2500, body: 3000, intro: 6000, title: 160, sub: 200, key: 40, name: 120, sent: 500, fix: 500, rubric: 240, spick: 20000, lz: 400 };

const plain = (v, max) =>
  typeof v === "string"
    ? v
        .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, max)
    : "";
const intIn = (v, lo, hi) => (Number.isInteger(v) && v >= lo && v <= hi ? v : null);
const safeId = (v) => (typeof v === "string" && /^[A-Za-z0-9_-]{1,32}$/.test(v) && v !== "__proto__" && v !== "constructor" && v !== "prototype" ? v : null);
const unique = (list) => new Set(list.map((x) => x.toLowerCase())).size === list.length;

// ------------------------------------------------------------ rich text (safe HTML)

const TAGS = new Set(["b", "strong", "i", "em", "s", "u", "br", "p", "ol", "ul", "li", "div", "h3", "h4", "small", "sub", "sup", "section", "table", "thead", "tbody", "tr", "th", "td", "code"]);
const VOID = new Set(["br"]);
// ib / merke / stack: the blocks of a round's explanation, its one yellow box, a table that stacks when narrow
const CLASSES = new Set(["pillars", "groups", "small", "ib", "merke", "stack"]);
const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", "#39": "'", nbsp: " " };
const decode = (s) => s.replace(/&(amp|lt|gt|quot|apos|#39|nbsp);/g, (_, e) => ENTITIES[e]);
const escape = (s) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

/**
 * Text from the model (or a hand-made course) as safe HTML: the tags of a short list without
 * attributes (a `class` from a short list stays), everything else as text. **bold** becomes <b>.
 */
function rich(v, max = MAX.why) {
  if (typeof v !== "string") return "";
  const src = v.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "").slice(0, max * 2);
  let html = richHtml(src);
  // too long: cut the source shorter until the result fits (never inside a tag or an entity)
  for (let cut = src.length; html.length > max && cut > 0; ) {
    cut = Math.floor(cut * 0.85);
    html = richHtml(src.slice(0, cut));
  }
  return html;
}

function richHtml(src) {
  const out = [];
  const open = [];
  let last = 0;
  const text = (s) => out.push(escape(decode(s)).replace(/\*\*([^*<>]{1,200}?)\*\*/g, "<b>$1</b>"));
  for (const m of src.matchAll(/<(\/?)([a-zA-Z][a-zA-Z0-9]{0,9})((?:\s+[a-zA-Z-]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?)*)\s*(\/?)>/g)) {
    if (m.index > last) text(src.slice(last, m.index));
    last = m.index + m[0].length;
    const name = m[2].toLowerCase();
    if (!TAGS.has(name)) continue;
    if (m[1]) {
      // a closing tag only where it closes something open
      const at = open.lastIndexOf(name);
      if (at < 0) continue;
      while (open.length > at) out.push(`</${open.pop()}>`);
      continue;
    }
    if (VOID.has(name)) {
      out.push(`<${name}>`);
      continue;
    }
    // a class (or several) from the short list stays, every other attribute goes
    const attr = /\bclass\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/i.exec(m[3] || "");
    const cls = attr ? [...new Set((attr[1] ?? attr[2] ?? attr[3]).split(/\s+/).filter((c) => CLASSES.has(c)))] : [];
    out.push(cls.length ? `<${name} class="${cls.join(" ")}">` : `<${name}>`);
    open.push(name);
  }
  if (last < src.length) text(src.slice(last));
  while (open.length) out.push(`</${open.pop()}>`);
  return out.join("").trim();
}

// ------------------------------------------------------------ one step

/**
 * A step as it can be played, or null with the reason in `why` of the second value (for tests
 * and the log). `ctx`: { lz: Set of objective ids, materialOf(material, page) -> {material, page}|null }
 */
function cleanStep(s, ctx = {}) {
  const fail = (reason) => [null, reason];
  if (!s || typeof s !== "object" || !TYPES.includes(s.t)) return fail("type");
  const out = { t: s.t };
  if (s.t !== "card") {
    out.q = plain(s.q, MAX.q);
    if (!out.q) return fail("no question");
  }
  switch (s.t) {
    case "card": {
      out.title = plain(s.title, MAX.title);
      out.body = rich(s.body, MAX.body);
      if (!out.title || !out.body) return fail("empty card");
      break;
    }
    case "mc": {
      const opts = (Array.isArray(s.opts) ? s.opts : []).map((x) => plain(x, MAX.opt)).filter(Boolean);
      if (opts.length < 2 || opts.length > 6 || opts.length !== (s.opts || []).length || !unique(opts)) return fail("mc options");
      if (intIn(s.a, 0, opts.length - 1) === null) return fail("mc answer");
      Object.assign(out, { opts, a: s.a });
      break;
    }
    case "multi": {
      const opts = (Array.isArray(s.opts) ? s.opts : []).map((x) => plain(x, MAX.opt)).filter(Boolean);
      if (opts.length < 3 || opts.length > 8 || opts.length !== (s.opts || []).length || !unique(opts)) return fail("multi options");
      const a = [...new Set(Array.isArray(s.a) ? s.a : [])];
      if (!a.length || a.length >= opts.length || a.some((x) => intIn(x, 0, opts.length - 1) === null)) return fail("multi answers");
      Object.assign(out, { opts, a: a.sort((x, y) => x - y) });
      break;
    }
    case "match": {
      const shared = Array.isArray(s.opts) ? s.opts.map((x) => plain(x, MAX.opt)).filter(Boolean) : null;
      if (shared && (shared.length !== s.opts.length || !unique(shared) || shared.length > 6)) return fail("match options");
      const items = [];
      for (const it of Array.isArray(s.items) ? s.items : []) {
        if (!it || typeof it !== "object") return fail("match item");
        const own = Array.isArray(it.opts) && it.opts.length ? it.opts.map((x) => plain(x, MAX.opt)).filter(Boolean) : null;
        if (own && (own.length !== it.opts.length || own.length < 2 || own.length > 5 || !unique(own))) return fail("match item options");
        const opts = own || shared;
        if (!opts || opts.length < 2) return fail("match without options");
        const text = plain(it.s, MAX.item);
        if (!text || intIn(it.a, 0, opts.length - 1) === null) return fail("match item answer");
        items.push(own ? { s: text, a: it.a, opts: own } : { s: text, a: it.a });
      }
      if (!items.length || items.length > 12) return fail("match items");
      if (shared && shared.length) out.opts = shared;
      out.items = items;
      break;
    }
    case "pairs": {
      const pairs = (Array.isArray(s.pairs) ? s.pairs : []).map((p) => (Array.isArray(p) ? [plain(p[0], MAX.item), plain(p[1], MAX.item)] : ["", ""]));
      if (pairs.length < 2 || pairs.length > 8 || pairs.some((p) => !p[0] || !p[1])) return fail("pairs");
      if (!unique(pairs.map((p) => p[0])) || !unique(pairs.map((p) => p[1]))) return fail("pairs not unique");
      out.pairs = pairs;
      break;
    }
    case "order": {
      const items = (Array.isArray(s.items) ? s.items : []).map((x) => plain(x, MAX.item)).filter(Boolean);
      if (items.length < 2 || items.length > 8 || items.length !== s.items.length || !unique(items)) return fail("order");
      out.items = items;
      break;
    }
    case "gap": {
      const words = (Array.isArray(s.words) ? s.words : []).map((x) => plain(x, MAX.opt)).filter(Boolean);
      const text = plain(s.text, 3000);
      if (!text || words.length < 1 || words.length > 14 || words.length !== s.words.length) return fail("gap words");
      const holes = [...text.matchAll(/\{(\d+)\}/g)].map((m) => Number(m[1]));
      if (holes.length !== words.length || new Set(holes).size !== holes.length || holes.some((n) => n >= words.length)) return fail("gap placeholders");
      if (!unique(words)) return fail("gap words not unique");
      const extra = (Array.isArray(s.extra) ? s.extra : []).map((x) => plain(x, MAX.opt)).filter(Boolean).filter((x) => !words.some((w) => w.toLowerCase() === x.toLowerCase()));
      Object.assign(out, { text, words, extra: [...new Set(extra)].slice(0, 6) });
      break;
    }
    case "hunt": {
      const sents = [];
      for (const x of Array.isArray(s.sents) ? s.sents : []) {
        const text = plain(x && x.s, MAX.sent);
        if (!text) return fail("hunt sentence");
        if (x.bad) {
          const fix = plain(x.fix, MAX.fix);
          if (!fix) return fail("hunt without fix");
          sents.push({ s: text, bad: true, fix });
        } else sents.push({ s: text });
      }
      const bad = sents.filter((x) => x.bad).length;
      if (sents.length < 3 || sents.length > 24 || !bad || bad === sents.length) return fail("hunt");
      out.sents = sents;
      break;
    }
    case "recall": {
      const items = [];
      for (const it of Array.isArray(s.items) ? s.items : []) {
        const name = plain(it && it.name, MAX.name);
        const keys = [...new Set((Array.isArray(it && it.keys) ? it.keys : []).map((k) => plain(k, MAX.key).toLowerCase()).filter((k) => k.length >= 3))].slice(0, 8);
        if (!name || !keys.length) return fail("recall item");
        items.push({ name, keys });
      }
      if (!items.length || items.length > 16) return fail("recall items");
      out.seconds = intIn(s.seconds, 20, 900) || Math.min(600, 30 + items.length * 15);
      out.items = items;
      break;
    }
    case "write": {
      const rubric = (Array.isArray(s.rubric) ? s.rubric : []).map((x) => plain(x, MAX.rubric)).filter(Boolean);
      out.model = rich(s.model, MAX.model);
      if (!rubric.length || rubric.length > 8 || !out.model) return fail("write");
      out.rubric = rubric;
      break;
    }
  }
  if (s.t !== "card" && s.t !== "write") {
    const why = rich(s.why, MAX.why);
    if (why) out.why = why;
  } else if (s.t === "write" && s.why) out.why = rich(s.why, MAX.why);
  if (s.lz != null && ctx.lz && ctx.lz.has(s.lz)) out.lz = s.lz;
  else if (s.lz != null && !ctx.lz && safeId(s.lz)) out.lz = s.lz;
  const pts = intIn(s.points, 1, 30);
  if (pts) out.points = pts;
  if (s.src && ctx.materialOf) {
    const at = ctx.materialOf(s.src.material, s.src.page);
    if (at) out.src = at;
  }
  return [out, ""];
}

/** The steps that can be played; the reasons for the dropped ones in `dropped`. */
function cleanSteps(list, ctx, dropped = []) {
  const out = [];
  for (const s of Array.isArray(list) ? list.slice(0, 40) : []) {
    const [step, reason] = cleanStep(s, ctx);
    if (step) out.push(step);
    else dropped.push(reason);
  }
  return out;
}

// ------------------------------------------------------------ a round's explanation (0.8.1)

const wordsOf = (html) => String(html || "").replace(/<[^>]+>/g, " ").replace(/&[a-z#0-9]+;/gi, " ").split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
/** About how long the explanation takes to read: 120 words a minute (new material, read to understand), 1 to 3. */
const readMinutes = (words) => Math.max(1, Math.min(3, Math.round(words / 120)));

/**
 * A round's explanation as the player shows it, or null: { minutes 1–3, title, body (safe HTML) }.
 * Without a title of its own it takes the round's. Fewer than 8 words explain nothing: dropped.
 */
function cleanIntro(x, roundTitle = "") {
  if (!x || typeof x !== "object") return null;
  const body = rich(x.body, MAX.intro);
  const words = wordsOf(body);
  if (words < 8) return null;
  const title = plain(x.title, MAX.title) || roundTitle;
  if (!title) return null;
  const minutes = Number.isInteger(x.minutes) ? Math.max(1, Math.min(3, x.minutes)) : readMinutes(words);
  return { minutes, title, body };
}

/** The same course with an explanation for the rounds that had none (`intros`: round id → intro); progress keys stay. */
function withIntros(course, intros) {
  if (!course || !intros) return course;
  return {
    ...course,
    rounds: course.rounds.map((r) => {
      if (r.intro || !intros[r.id]) return r;
      const intro = cleanIntro(intros[r.id], r.title);
      return intro ? { ...r, intro } : r;
    }),
  };
}

// ------------------------------------------------------------ a whole course

/**
 * A course as the player uses it, or null. Takes both a course this app made and a hand-made
 * one (the reference trainer's content.js shape: { exam, lz, rounds, mock, spick }). `materialOf` keeps
 * a step's source only where it names material and page this exam has.
 */
function clean(raw, { materialOf = null, dropped = [] } = {}) {
  if (!raw || typeof raw !== "object") return null;
  const lz = [];
  for (const l of Array.isArray(raw.lz) ? raw.lz.slice(0, 16) : []) {
    const id = safeId(l && l.id);
    const text = plain(l && l.text, MAX.lz);
    if (id && text && !lz.some((x) => x.id === id)) lz.push({ id, text });
  }
  const ctx = { lz: new Set(lz.map((l) => l.id)), materialOf };
  const rounds = [];
  for (const r of Array.isArray(raw.rounds) ? raw.rounds.slice(0, 16) : []) {
    if (!r || typeof r !== "object") continue;
    const id = safeId(r.id) || `r${rounds.length + 1}`;
    if (id === "mock" || rounds.some((x) => x.id === id)) continue;
    const steps = cleanSteps(r.steps, ctx, dropped);
    if (!steps.some((s) => s.t !== "card")) continue;
    const topic = safeId(r.topic);
    const title = plain(r.title, MAX.title) || `${rounds.length + 1}`;
    const intro = cleanIntro(r.intro, title);
    rounds.push({ id, title, sub: plain(r.sub, MAX.sub), minutes: intIn(r.minutes, 1, 120) || Math.max(3, Math.round(steps.length * 1.5)), ...(intro ? { intro } : {}), steps, ...(topic ? { topic } : {}) });
  }
  if (!rounds.length) return null;
  let mock = null;
  if (raw.mock && typeof raw.mock === "object") {
    const steps = cleanSteps(raw.mock.steps, ctx, dropped).filter((s) => s.t !== "card");
    for (const s of steps) s.points = s.points || 1;
    if (steps.length >= 2)
      mock = {
        id: "mock",
        title: plain(raw.mock.title, MAX.title),
        sub: plain(raw.mock.sub, MAX.sub),
        minutes: intIn(raw.mock.minutes, 5, 180) || Math.max(10, steps.length * 2),
        note: plain(raw.mock.note, 600),
        steps,
      };
  }
  const e = raw.exam && typeof raw.exam === "object" ? raw.exam : {};
  return {
    v: 1,
    id: typeof raw.id === "string" && /^[A-Za-z0-9-]{8,40}$/.test(raw.id) ? raw.id : undefined,
    exam: { title: plain(e.title, MAX.title), day: plain(e.day, 40), budget: intIn(e.budget, 10, 6000) || rounds.reduce((a, r) => a + r.minutes, 0) + (mock ? mock.minutes : 0) },
    lz,
    rounds,
    mock,
    spick: rich(raw.spick, MAX.spick),
    made: typeof raw.made === "string" && /^\d{4}-\d{2}-\d{2}$/.test(raw.made) ? raw.made : undefined,
    model: plain(raw.model, 80) || undefined,
    langs: Array.isArray(raw.langs) ? raw.langs.filter((l) => /^[a-z]{2}$/.test(l)).slice(0, 2) : undefined,
  };
}

// ------------------------------------------------------------ what the model is asked for

/** One step as the model writes it: one flat object for every type (unused fields empty). */
const s = { type: "string" };
const n = { type: "integer" };
const b = { type: "boolean" };
const obj = (properties) => ({ type: "object", properties, required: Object.keys(properties), additionalProperties: false });
const arr = (items) => ({ type: "array", items });
const STEP = obj({
  t: { type: "string", enum: TYPES },
  lz: n,
  q: s,
  title: s,
  body: s,
  opts: arr(s),
  a: n,
  answers: arr(n),
  items: arr(obj({ s, a: n, opts: arr(s) })),
  pairs: arr(obj({ left: s, right: s })),
  order: arr(s),
  text: s,
  words: arr(s),
  extra: arr(s),
  sents: arr(obj({ s, bad: b, fix: s })),
  seconds: n,
  recall: arr(obj({ name: s, keys: arr(s) })),
  rubric: arr(s),
  model: s,
  why: s,
  points: n,
  book: n,
  page: n,
});
// 0.8.1: the explanation before the questions, as blocks (the app makes the HTML): a heading, short
// paragraphs with **bold** key terms, a small table where it helps, one of them the yellow «Merke» box.
const INTRO = obj({ title: s, blocks: arr(obj({ title: s, text: s, table: arr(arr(s)), merke: b })) });
// the intro comes before the steps: the model writes it first, the questions then test what it explains
const ROUND = obj({ title: s, sub: s, intro: INTRO, steps: arr(STEP) });
const INTRO_ONLY = obj({ intro: INTRO });
const FINISH = obj({
  mock: obj({ title: s, sub: s, note: s, steps: arr(STEP) }),
  spick: arr(obj({ title: s, lines: arr(s), table: arr(arr(s)) })),
});

/** A step as the model wrote it (flat) in the player's shape; `lzIds[n]` names objective n. */
function fromModel(x, lzIds = []) {
  if (!x || typeof x !== "object") return null;
  const step = { t: x.t, q: x.q, why: x.why };
  if (Number.isInteger(x.lz) && lzIds[x.lz]) step.lz = lzIds[x.lz];
  if (Number.isInteger(x.points) && x.points > 0) step.points = x.points;
  if (Number.isInteger(x.book) && Number.isInteger(x.page) && x.book > 0 && x.page > 0) step.src = { material: x.book, page: x.page };
  switch (x.t) {
    case "card":
      return { ...step, title: x.title, body: String(x.body || "").replace(/\n+/g, "<br>") };
    case "mc":
      return { ...step, opts: x.opts, a: x.a };
    case "multi":
      return { ...step, opts: x.opts, a: x.answers };
    case "match": {
      const shared = (x.opts || []).length ? x.opts : null;
      return { ...step, ...(shared ? { opts: shared } : {}), items: (x.items || []).map((it) => ((it.opts || []).length ? { s: it.s, a: it.a, opts: it.opts } : { s: it.s, a: it.a })) };
    }
    case "pairs":
      return { ...step, pairs: (x.pairs || []).map((p) => [p.left, p.right]) };
    case "order":
      return { ...step, items: x.order };
    case "gap":
      return { ...step, text: x.text, words: x.words, extra: x.extra };
    case "hunt":
      return { ...step, sents: (x.sents || []).map((y) => (y.bad ? { s: y.s, bad: true, fix: y.fix } : { s: y.s })) };
    case "recall":
      return { ...step, seconds: x.seconds, items: (x.recall || []).map((y) => ({ name: y.name, keys: y.keys })) };
    case "write":
      return { ...step, rubric: x.rubric, model: x.model };
    default:
      return null;
  }
}

/** The cheat sheet from the model's sections, as safe HTML. */
function spickHtml(sections) {
  const esc = (v) => escape(plain(v, 600)).replace(/\*\*([^*<>]{1,200}?)\*\*/g, "<b>$1</b>");
  return (Array.isArray(sections) ? sections.slice(0, 12) : [])
    .map((sec) => {
      const title = plain(sec && sec.title, MAX.title);
      const lines = (sec && Array.isArray(sec.lines) ? sec.lines : []).map(esc).filter(Boolean).slice(0, 12);
      const rows = (sec && Array.isArray(sec.table) ? sec.table : []).filter((r) => Array.isArray(r) && r.length >= 2).slice(0, 12);
      if (!title && !lines.length && !rows.length) return "";
      const table = rows.length ? `<table>${rows.map((r, i) => `<tr>${r.slice(0, 4).map((c) => (i === 0 ? `<th>${esc(c)}</th>` : `<td>${esc(c)}</td>`)).join("")}</tr>`).join("")}</table>` : "";
      return `<section><h3>${escape(title)}</h3>${lines.map((l) => `<p>${l}</p>`).join("")}${table}</section>`;
    })
    .join("");
}

/** A round's explanation from the model's blocks: { title, body } as safe HTML (one yellow box at most), or null. */
function introFromModel(x) {
  if (!x || typeof x !== "object") return null;
  const line = (v) => escape(plain(v, 700)).replace(/\*\*([^*<>]{1,200}?)\*\*/g, "<b>$1</b>");
  let merke = false;
  const body = (Array.isArray(x.blocks) ? x.blocks.slice(0, 8) : [])
    .map((bl) => {
      if (!bl || typeof bl !== "object") return "";
      const title = plain(bl.title, MAX.title);
      // a blank line starts a new paragraph, a line break a new line
      const paras = (typeof bl.text === "string" ? bl.text : "")
        .split(/\n\s*\n/)
        .map((p) => p.split("\n").map(line).filter(Boolean).slice(0, 12).join("<br>"))
        .filter(Boolean)
        .slice(0, 6);
      const rows = (Array.isArray(bl.table) ? bl.table : []).filter((r) => Array.isArray(r) && r.length >= 2).slice(0, 9);
      const cols = rows.length ? Math.min(4, rows[0].length) : 0;
      const table =
        rows.length >= 2
          ? `<table${cols >= 3 ? ' class="stack"' : ""}>${rows.map((r, i) => `<tr>${Array.from({ length: cols }, (_, k) => (i === 0 ? `<th>${line(r[k])}</th>` : `<td>${line(r[k])}</td>`)).join("")}</tr>`).join("")}</table>`
          : "";
      if (!title && !paras.length && !table) return "";
      const yellow = Boolean(bl.merke) && !merke;
      if (yellow) merke = true;
      return `<div class="ib${yellow ? " merke" : ""}">${title ? `<h3>${escape(title)}</h3>` : ""}${paras.map((p) => `<p>${p}</p>`).join("")}${table}</div>`;
    })
    .join("");
  return body ? { title: x.title, body } : null;
}

// ------------------------------------------------------------ grades and readiness

/** The grade for a share of the points (0..1) on the exam's scale, as the app shows it elsewhere. */
function gradeOf(share, scale = "ch") {
  const p = Math.max(0, Math.min(1, share));
  if (scale === "pct") return Math.round(p * 100);
  if (scale === "de") return Math.round((6 - 5 * p) * 10) / 10;
  return Math.round((1 + 5 * p) * 10) / 10;
}

/** How many minutes each round gets: the rounds share most of the time by the topics' share, the mock exam the rest. */
function budgetOf(minutesTotal, shares) {
  const total = Math.max(20, Math.min(240, Math.round(minutesTotal || 120)));
  const mock = Math.max(10, Math.min(30, Math.round(total * 0.2)));
  const left = Math.max(10, total - mock - Math.round(total * 0.08)); // a little time for the review of mistakes
  const sum = shares.reduce((a, x) => a + (x > 0 ? x : 0), 0) || shares.length || 1;
  const rounds = shares.map((x) => Math.max(4, Math.round((left * (x > 0 ? x : 1 / shares.length)) / sum)));
  return { total, mock, rounds };
}


// ------------------------------------------------------------ the person's progress

const KEY = /^[A-Za-z0-9_-]{1,32}:\d{1,3}$/;
const INTRO_KEY = /^[A-Za-z0-9_-]{1,32}:intro$/; // 0.8.1: a round's explanation was read (in `seen` only)
const share = (v) => (typeof v === "number" && Number.isFinite(v) ? Math.max(0, Math.min(1, Math.round(v * 1000) / 1000)) : 0);
const count = (v, hi) => (Number.isInteger(v) && v >= 0 ? Math.min(v, hi) : 0);

/** What the window sends as the person's progress on the learning path, checked (keys of steps that exist). */
function cleanLearn(l, course) {
  if (!l || typeof l !== "object" || !course) return null;
  const known = new Set([...course.rounds, ...(course.mock ? [course.mock] : [])].flatMap((r) => r.steps.map((_, i) => `${r.id}:${i}`)));
  const steps = {};
  for (const [k, v] of Object.entries(l.steps && typeof l.steps === "object" ? l.steps : {}).slice(0, 2000)) {
    if (!KEY.test(k) || !known.has(k) || !v || typeof v !== "object") continue;
    steps[k] = { best: share(v.best), last: share(v.last), n: count(v.n, 9999) };
  }
  const intros = new Set(course.rounds.filter((r) => r.intro).map((r) => `${r.id}:intro`));
  const seen = {};
  for (const k of Object.keys(l.seen && typeof l.seen === "object" ? l.seen : {}).slice(0, 2000)) if ((KEY.test(k) && known.has(k)) || (INTRO_KEY.test(k) && intros.has(k))) seen[k] = 1;
  const m = l.mock && typeof l.mock === "object" ? l.mock : null;
  return {
    v: 1,
    updated: count(l.updated, 1e14),
    steps,
    seen,
    wrong: [...new Set((Array.isArray(l.wrong) ? l.wrong : []).filter((k) => typeof k === "string" && KEY.test(k) && known.has(k)))].slice(0, 500),
    combo: count(l.combo, 9999),
    best: count(l.best, 9999),
    secs: count(l.secs, 1e7),
    mock: m && Number.isFinite(m.points) && Number.isFinite(m.max) && m.max > 0 ? { points: Math.max(0, Math.min(m.max, m.points)), max: Math.min(1000, m.max), grade: Number.isFinite(m.grade) ? m.grade : 0, at: count(m.at, 1e14), mins: count(m.mins, 10000) } : null,
  };
}

module.exports = { cleanLearn, TYPES, STEP, ROUND, FINISH, INTRO_ONLY, rich, cleanStep, cleanSteps, clean, cleanIntro, withIntros, introFromModel, readMinutes, wordsOf, fromModel, spickHtml, gradeOf, budgetOf };
