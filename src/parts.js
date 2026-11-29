// 0.7: the sub-questions of a book exercise, cleaned: from the AI's answer and from a shared file
// alike (a file comes from outside, so every field is checked and capped, and a solution from a
// file is never "confirmed").
const KINDS = ["text", "long", "number", "choice"];

const str = (v, max) => (typeof v === "string" ? v.replace(/\u0000/g, "").replace(/\s+/g, " ").trim().slice(0, max) : "");
const int = (v, lo, hi, d) => (Number.isInteger(v) && v >= lo && v <= hi ? v : d);
const num = (v, lo, hi, d) => (typeof v === "number" && Number.isFinite(v) && v >= lo && v <= hi ? v : d);
const texts = (v, n, max) => (Array.isArray(v) ? v.slice(0, n).map((x) => str(x, max)).filter(Boolean) : []);
const keyOf = (group, label) => String((group || "") + (label || "")).toLowerCase().replace(/[^a-z0-9]+/g, "");

/**
 * The parts of a task, cleaned. `raw`: the AI's parts (snake_case) or a stored or shared task's
 * parts (camelCase). `trusted`: true for this Mac's own data (keeps `checked` and the solution's
 * source), false for a shared file. At most 40 parts, each key once.
 */
function clean(raw, { trusted = false } = {}) {
  const seen = new Set();
  const out = [];
  let group = "";
  let groupPrompt = "";
  for (const p of Array.isArray(raw) ? raw.slice(0, 40) : []) {
    if (!p || typeof p !== "object") continue;
    const g = str(p.group, 8);
    if (g !== group) {
      group = g;
      groupPrompt = "";
    }
    const gp = str(p.group_prompt ?? p.groupPrompt, 1200);
    if (gp) groupPrompt = gp;
    const label = str(String(p.label ?? ""), 8);
    const prompt = str(p.prompt, 1500);
    const key = keyOf(group, label) || String(out.length);
    if (seen.has(key) || (!prompt && !label)) continue;
    seen.add(key);
    const kind = KINDS.includes(p.kind) ? p.kind : "text";
    const choices = kind === "choice" ? texts(p.choices, 6, 200) : [];
    const bookAnswer = str(p.book_answer ?? p.bookAnswer, 1500);
    out.push({
      key,
      group,
      groupPrompt: out.length && out[out.length - 1].group === group && group ? "" : groupPrompt,
      label,
      prompt,
      kind: kind === "choice" && choices.length < 2 ? "text" : kind,
      value: num(p.value, -1e15, 1e15, 0),
      tolerance: num(p.tolerance, 0, 1e9, 0),
      unit: str(p.unit, 20),
      choices,
      correct: int(p.correct, -1, 5, -1),
      answer: str(p.answer, 1500),
      accept: texts(p.accept, 6, 300),
      keys: texts(p.keys, 6, 120),
      bookAnswer,
      // The solution shown: the book's or a solutions file's (once found on this Mac), else the AI's.
      solution: (trusted && str(p.solution, 1500)) || str(p.answer, 1500),
      // "book" / "file": the solution was found printed on this Mac; "none": the AI's, not confirmed.
      checked: trusted && (p.checked === "book" || p.checked === "file") ? p.checked : "none",
    });
  }
  return out;
}

module.exports = { clean, keyOf };
