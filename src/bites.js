// 0.7 (builder A): small theory steps. A topic's summary holds 3 to 6 "bites": 2 to 4 sentences
// on one thing, with its terms marked, the page it comes from, the book's exercises that practise
// it, and 1 or 2 quick questions. In a bilingual exam every text is there in both languages
// ("text" and "second"). Cleaned the same way from the AI and from a shared file.
const str = (v, max) => (typeof v === "string" ? v.replace(/\u0000/g, "").replace(/\s+/g, " ").trim().slice(0, max) : "");
const int = (v, lo, hi, d) => (Number.isInteger(v) && v >= lo && v <= hi ? v : d);
const texts = (v, n, max) => (Array.isArray(v) ? v.slice(0, n).map((x) => str(x, max)).filter(Boolean) : []);

/**
 * The bites, cleaned. `materialOf(book, page)`: the material id and page for the AI's book
 * number and page (or null: the page is left out); a stored or shared bite has them already and
 * `ids` (the exam's material ids) checks them.
 */
function clean(raw, { materialOf = null, ids = null } = {}) {
  const out = [];
  for (const b of Array.isArray(raw) ? raw.slice(0, 8) : []) {
    if (!b || typeof b !== "object") continue;
    const text = str(b.text, 900);
    if (!text) continue;
    let where = null;
    if (materialOf) where = materialOf(b.book, b.page);
    else if (ids && ids.has(b.material) && int(b.page, 1, 100000, 0)) where = { material: b.material, page: b.page };
    out.push({
      title: str(b.title, 120),
      titleSecond: str(b.title_second ?? b.titleSecond, 120),
      text,
      second: str(b.text_second ?? b.second, 900),
      terms: (Array.isArray(b.terms) ? b.terms.slice(0, 6) : [])
        .map((x) => (x && typeof x === "object" ? { term: str(x.term, 80), second: str(x.term_second ?? x.second, 80) } : null))
        .filter((x) => x && x.term),
      ...(where ? { material: where.material, page: where.page } : {}),
      exercises: texts(b.exercises, 4, 20),
      checks: (Array.isArray(b.checks) ? b.checks.slice(0, 2) : [])
        .map((c) => (c && typeof c === "object" ? { question: str(c.question, 400), second: str(c.question_second ?? c.second, 400), answer: str(c.answer, 400), accept: texts(c.accept, 6, 200), keys: texts(c.keys, 4, 120) } : null))
        .filter((c) => c && c.question && c.answer),
    });
  }
  return out.length >= 2 ? out : [];
}

module.exports = { clean };
