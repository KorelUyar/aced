// 0.7 (builder A): the solution of each sub-question, from the book itself or a solutions file,
// matched by position on the page: a solution line belongs to the sub-question printed above it.
// Pure functions: the PDF is read in pdf-worker.js.
const words = require("./words");

const LETTER = /^\(?([a-z])\)\s*/i; // a) b) (c)
const NUMBER = /^\(?(\d{1,2})\)\s*/; // 1) 2)

/** Does a row start the exercise `label` ("10", "14", "3.2")? A number at the left, maybe with a dot. */
function startsExercise(row, label, left) {
  const want = String(label).trim().toLowerCase().replace(/[\s.]+$/, "");
  if (!want) return false;
  const m = /^(\d{1,3}(?:\.\d{1,2})?)\s*\.?(?:\s|$)/.exec(row.text);
  return Boolean(m && m[1] === want && row.x <= left + 25);
}

/** Any exercise heading: a number with a dot at the left edge ("11.", "12 .") followed by a title. */
const anyExercise = (row, left) => row.x <= left + 25 && /^\d{1,3}\s*\.\s*\S/.test(row.text);

/**
 * The rows of one exercise on a page: from its heading to the next heading. Without a heading on
 * the page (the exercise runs on from the page before), from the top to the first heading.
 */
function regionOf(rows, label) {
  const left = Math.min(...rows.map((r) => r.x), 1e9);
  const start = rows.findIndex((r) => startsExercise(r, label, left));
  const from = start >= 0 ? start : 0;
  let to = rows.length;
  for (let i = from + 1; i < rows.length; i++) if (anyExercise(rows[i], left)) {
    to = i;
    break;
  }
  if (start < 0 && from === 0 && to === rows.length && rows.some((r) => anyExercise(r, left))) return null;
  return { rows: rows.slice(from, to), top: rows[from] ? rows[from].y + 6 : 1e9, bottom: to < rows.length ? rows[to].y + 3 : -1e9, found: start >= 0 };
}

/** The sub-question labels in a region, top to bottom: { key, y }, letters and numbers nested under them. */
function labelsOf(region) {
  const out = [];
  let group = "";
  for (const r of region.rows) {
    const l = LETTER.exec(r.text);
    if (l) {
      group = l[1].toLowerCase();
      out.push({ key: group, group: "", label: group, y: r.y });
      continue;
    }
    const n = NUMBER.exec(r.text);
    if (n) out.push({ key: group + n[1], group, label: n[1], y: r.y });
  }
  return out;
}

/**
 * The solution text of each sub-question: `extra` lines ({ y, text }) between the region's top and
 * bottom go to the nearest label above them. `rows`: the page's own rows, to name a line's row
 * ("Franchise: CHF 500") where the solution sits beside a printed row label. Returns { key: text }.
 */
function assign(region, extra, rows = []) {
  const labels = labelsOf(region);
  const out = {};
  const inside = extra.filter((l) => l.y <= region.top && l.y > region.bottom && l.text.trim() && !/^lösung (anzeigen|ausblenden)$/i.test(l.text.trim()));
  for (const l of inside) {
    const above = labels.filter((x) => x.y >= l.y - 3);
    const at = above.length ? above[above.length - 1] : labels.length ? null : { key: "" };
    if (!at) continue;
    // A printed row label at the same height on the left, like «Franchise» in a table.
    const beside = rows.find((r) => Math.abs(r.y - l.y) <= 4 && r.text.length <= 40 && !LETTER.test(r.text) && !NUMBER.test(r.text));
    const text = beside && !l.text.startsWith(beside.text) ? `${beside.text}: ${l.text}` : l.text;
    // A line that runs on (no row label, the line before has no full stop) joins with a space.
    const runsOn = out[at.key] && !beside && !/[.!?:]$/.test(out[at.key]);
    out[at.key] = out[at.key] ? `${out[at.key]}${runsOn ? " " : "; "}${text}` : text;
  }
  return out;
}

/** The lines of a solutions file's page that the book's page does not have: the solutions. */
function extraLines(solRows, bookRows) {
  const have = new Set(bookRows.map((r) => words.fold(r.text)));
  return solRows.filter((r) => !have.has(words.fold(r.text)) && !/persönliches exemplar|verlag skv|^\d{1,4}$/i.test(r.text)).map((r) => ({ y: r.y, text: r.text }));
}

/**
 * Puts found solutions on a task's parts (changed in place): `found` maps a part key to its text,
 * `source` is "book" or "file". A part keeps the AI's solution where nothing was found. Returns
 * how many parts got one.
 */
function apply(task, found, source) {
  let n = 0;
  for (const p of task.parts || []) {
    if (p.checked !== "none") continue;
    const text = found[p.key] ?? (task.parts.length === 1 ? found[""] : undefined) ?? (p.group && task.parts.filter((x) => x.group === p.group).length === 1 ? found[p.group] : undefined);
    if (!text || !String(text).trim()) continue;
    p.solution = String(text).replace(/\s+/g, " ").trim().slice(0, 1500);
    p.checked = source;
    // The book's words count as a right answer too.
    if (p.kind !== "number" && p.kind !== "choice") p.accept = [...new Set([p.solution, ...(p.accept || [])])].slice(0, 6);
    n++;
  }
  return n;
}

/** The page of a solutions file that holds this exercise: the one with most of its words. */
function pageOf(pages, task) {
  const want = words.tokens([task.prompt, ...(task.parts || []).map((p) => p.prompt)].join(" ").slice(0, 600)).filter((w) => w.length >= 5);
  if (want.length < 3) return 0;
  let best = 0;
  let score = 0;
  pages.forEach((text, i) => {
    const have = new Set(words.tokens(text));
    const s = want.filter((w) => have.has(w)).length / want.length;
    if (s > score) {
      score = s;
      best = i + 1;
    }
  });
  return score >= 0.6 ? best : 0;
}

/**
 * A book with the solutions printed under each sub-question (a teacher's solutions file used as
 * the book): the lines from a part's label to the next label, without the ones that repeat the
 * question, are its printed solution. It counts when it agrees with the AI's solution (the same
 * exercise was found); the printed words then replace the AI's. Changes the task in place.
 */
const FOOTER = /persönliches exemplar|verlag skv|^\d{1,4}$/i;
function confirmPrinted(task, region) {
  const labels = labelsOf(region);
  let n = 0;
  for (const p of task.parts || []) {
    if (p.checked !== "none" || !p.solution) continue;
    const i = labels.findIndex((l) => l.key === p.key);
    if (i < 0) continue;
    const next = labels.slice(i + 1).find((l) => l.y < labels[i].y - 1);
    const asked = new Set(words.tokens(`${task.prompt || ""} ${p.prompt || ""}`));
    const block = region.rows.filter((r) => r.y <= labels[i].y + 1 && (!next || r.y > next.y + 1) && r.y > region.bottom && !FOOTER.test(r.text.trim()));
    // The question comes first (its label row and the rows that repeat it), then the solution.
    let open = false;
    const printed = block
      .map((r, k) => ({ k, text: r.text.replace(LETTER, "").replace(NUMBER, "").trim() }))
      .filter(({ k, text }) => {
        const w = words.tokens(text);
        if (!open) open = k > 0 && w.length > 0 && w.filter((x) => asked.has(x)).length / w.length < 0.85;
        return open && w.length > 0;
      })
      .map((x) => x.text);
    const have = new Set(words.tokens(printed.join(" ")));
    const want = words.tokens(p.solution);
    if (!have.size || !want.length) continue;
    const shared = [...have].filter((w) => want.some((x) => words.near(x, w))).length;
    if (shared / Math.min(have.size, want.length) < 0.6) continue;
    p.solution = printed.join("; ").replace(/\s+/g, " ").trim().slice(0, 1500);
    p.checked = "file";
    if (p.kind !== "number" && p.kind !== "choice") p.accept = [...new Set([p.solution, ...(p.accept || [])])].slice(0, 6);
    n++;
  }
  return n;
}

module.exports = { regionOf, labelsOf, assign, extraLines, apply, pageOf, confirmPrinted };
