// From material to strategy, formula sheet, exam questions and answers to the student's own
// questions. Text is read locally; the model only ever gets what a step needs: first the table
// of contents to find the pages, then those pages.
const files = require("./files");
const ai = require("./ai");
const P = require("./prompts");
const search = require("./search");
const answers = require("./answers");

const coded = (code, detail) => Object.assign(new Error(code), { code, detail });

const SOURCE_CHARS = 220000; // pages of books and other material sent for the strategy (about 65k tokens)
const SMALL_SOURCE = 30000; // a source this small is sent whole
const OBJECTIVE_CHARS = 30000;
const QUIZ_CHARS = 90000; // pages a set of questions is written from
const HELP_CHARS = 60000; // pages sent with one question to the helper
const OUTLINE_CHARS = 30000; // tables of contents sent with it
const tokens = (chars) => Math.ceil(chars / 3.3);
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));

// ------------------------------------------------------------ material as text

/** What can be used: sources (books, slides, notes, old exams) numbered from 1, and the objectives. */
function gather(exam) {
  const usable = exam.materials.filter((m) => !m.scanned).map((m) => ({ m, data: files.readText(m.hash) })).filter((x) => x.data);
  const sources = usable.filter((x) => x.m.kind !== "objectives").map((x, i) => ({ ...x, n: i + 1 }));
  const objectives = usable.filter((x) => x.m.kind === "objectives").map((x) => x.data.pages.join("\n")).join("\n\n").slice(0, OBJECTIVE_CHARS);
  return { sources, objectives, scanned: exam.materials.filter((m) => m.scanned) };
}

const KIND_WORDS = { book: "book", slides: "slides", notes: "notes", oldExam: "old exam" };

/** `selection`: Map(source number -> sorted page numbers). */
function pagesBlock(sources, selection) {
  const parts = [];
  for (const s of sources) {
    const pages = selection.get(s.n);
    if (!pages || !pages.length) continue;
    const body = pages.map((p) => `[[book ${s.n}, page ${p}]]\n${s.data.pages[p - 1]}`).join("\n\n");
    parts.push(`<book n="${s.n}" kind="${KIND_WORDS[s.m.kind] || "book"}" title=${JSON.stringify(s.m.title)} pages="${s.m.pages}">\n${body}\n</book>`);
  }
  return parts.join("\n\n");
}

function outlineBlock(s) {
  const lines =
    s.data.outline.length >= 5
      ? s.data.outline.map((o) => `${"  ".repeat(o.depth)}page ${o.page}: ${o.title}`)
      : s.data.pages.map((text, i) => `page ${i + 1}: ${(text.split("\n").find((l) => l.trim()) || "").trim().slice(0, 90)}`);
  return `<book n="${s.n}" kind="${KIND_WORDS[s.m.kind] || "book"}" title=${JSON.stringify(s.m.title)} pages="${s.m.pages}">\n${lines.join("\n")}\n</book>`;
}

const material = (objectives, body) =>
  `<material>\n${objectives ? `<objectives>\n${objectives}\n</objectives>\n\n` : ""}${body}\n</material>`;

const allPages = (s) => Array.from({ length: s.data.pages.length }, (_, i) => i + 1);
const charsOf = (s, pages) => pages.reduce((sum, p) => sum + s.data.pages[p - 1].length, 0);

/** Sources small enough go in whole; the others need the "find the pages" step. */
function split(sources) {
  const total = sources.reduce((sum, s) => sum + s.m.chars, 0);
  if (total <= SOURCE_CHARS) return { whole: sources, large: [], budget: 0 };
  const whole = sources.filter((s) => s.m.chars <= SMALL_SOURCE);
  const large = sources.filter((s) => s.m.chars > SMALL_SOURCE);
  const budget = Math.max(40000, SOURCE_CHARS - whole.reduce((sum, s) => sum + s.m.chars, 0));
  return { whole, large, budget };
}

// ------------------------------------------------------------ estimate

// Of the pages it may ask for from a large book, a model takes well under half (30% in the
// real runs so far). The estimate says what to expect and what it can be at most.
const EXPECTED_PICK = 0.4;

function estimate(exam) {
  const g = gather(exam);
  // Learning objectives alone are not enough: there must be something to read and cite.
  const blocked = g.sources.length ? null : g.scanned.length ? "scanned" : "noMaterial";
  const { whole, large, budget } = split(g.sources);
  const calls = large.length ? 2 : 1;
  const fixed = whole.reduce((sum, s) => sum + s.m.chars, 0) + g.objectives.length + calls * (P.SYSTEM.length + 2500);
  const locateChars = large.length ? large.reduce((sum, s) => sum + outlineBlock(s).length, 0) + g.objectives.length : 0;
  // 0.7 fix: after the strategy, each topic gets its summary with small steps and its exercises
  // (copied, then solved again): about three requests per topic, each with its pages and the
  // instructions, and long answers. Measured on a real 18-page chapter with 8 topics: about
  // 160'000 tokens in and 100'000 out beyond the strategy.
  const bookChars = whole.reduce((sum, s) => sum + s.m.chars, 0) + (large.length ? budget * EXPECTED_PICK : 0);
  const learnIn = (topics) => topics * 3 * 5000 + 3 * tokens(bookChars);
  return {
    blocked,
    input: tokens(fixed + locateChars + (large.length ? budget * EXPECTED_PICK : 0)) + learnIn(8),
    inputMax: tokens(fixed + locateChars + (large.length ? budget : 0)) + learnIn(12),
    // The formula sheet is written right after, from the same pages (read a second time).
    again: tokens(whole.reduce((sum, s) => sum + s.m.chars, 0) + g.objectives.length + (large.length ? budget * EXPECTED_PICK : 0)),
    // The answers themselves are small; the model's own thinking is billed as output too.
    output: (large.length ? 5000 : 4000) + 3000 + 8 * 12000,
    finds: large.length > 0,
    sources: g.sources.length,
    scanned: g.scanned.map((m) => m.title),
    noObjectives: !g.objectives,
  };
}

// ------------------------------------------------------------ checking references against the book

/**
 * 2: the label stands on this page the way an exercise number does: at the start of a line or
 * of a column, or right after another numbered item ("5. 6. 7."), and followed by a full stop
 * or a bracket, or with the word for exercise in front of it. 1: it appears somewhere, for
 * example at the end of a sentence ("a pH of 2."). 0: not there.
 *
 * `recognised`: the text was read from pictures of the pages (see ocr.js). There a "1." can
 * come out as "l." or "i.", a "5." as "S.", and a number at the start of a column can lose its
 * full stop. Such a reading also counts as 2, but only between its neighbours: when a number
 * just below it stands earlier on the page as an exercise number, or one just above it later,
 * and neither of the two next to it stands on the wrong side. A line that happens to start
 * with "S." or "I." is not taken for an exercise on its own, and neither is part "i)" of
 * exercise 2.
 */
function findLabel(text, label, recognised = false) {
  const core = String(label).trim().replace(/^(aufgabe|übung|uebung|exercise|problem|nr\.?|no\.?|ex\.?)\s*/i, "").replace(/[.):]+$/, "");
  if (!core || !text) return 0;
  const escaped = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s*");
  const word = "(?:aufgabe|übung|uebung|exercise|problem|nr\\.?)";
  /** Where a label first stands the way an exercise number does, or -1. */
  const standsAt = (wanted) => {
    const esc = escaped(wanted);
    const patterns = [
      // "7." or "7)" where a list number can stand
      `(?:^|\\n|[.:;)][ \\t]+|\\t|[ ]{2,})${esc}[ \\t]*[.):]`,
      // alone at the start of a line, with the text of the exercise after it
      `(?:^|\\n)[ \\t]*${esc}(?:[ \\t]|\\n|$)`,
      // "Aufgabe 7", "Exercise 12 a"
      `${word}[ \\t]*${esc}(?![0-9A-Za-z])`,
    ];
    const found = patterns.map((p) => text.search(new RegExp(p, "i"))).filter((i) => i >= 0);
    return found.length ? Math.min(...found) : -1;
  };
  if (standsAt(core) >= 0) return 2;
  // A label with a letter in it ("Ü1", "A3") first on its line, or first in a table row after
  // the row's number (a spreadsheet printed by Aced) or after a "|": a table of exercises.
  if (/\p{L}/u.test(core) && new RegExp(`(?:^|\\|)[ \\t]*(?:\\d{1,5}[ \\t]+)?${escaped(core)}(?=[ \\t|]|$)`, "imu").test(text)) return 2;
  // A part of an exercise ("6 b", "6b"): the exercise stands, and the part's letter after it ("b)", "(b)").
  const part = /^(\d{1,3})\s*\.?\s*([a-z])\)?$/i.exec(core);
  if (part) {
    const at = standsAt(part[1]);
    if (at >= 0 && new RegExp(`(?:^|\\n|[ \\t(])${part[2]}[).]`, "i").test(text.slice(at))) return 2;
  }
  if (recognised && /^\d{1,3}$/.test(core)) {
    const n = Number(core);
    const lookalike = { 0: "[0Oo]", 1: "[1lIi|]", 5: "[5Ss]" };
    const shape = [...core].map((digit) => lookalike[digit] || digit).join("");
    const misread = new RegExp(
      // "l." for "1." at the start of a line or of a column, with words after it (not "S. 45", a page)
      `(?:^|\\n|[ ]{2,})[ \\t]*(${shape})[ \\t]*[.)](?=[ \\t]+[^\\d\\s]|[ \\t]*(?:\\n|$))` +
        // "12 Berechne" at the start of a column: the number without its full stop
        `|[ ]{2,}${core}[ \\t]+(?=\\p{Lu})`,
      "gu",
    );
    const [lower2, lower, higher, higher2] = [n - 2, n - 1, n + 1, n + 2].map((m) => (m > 0 ? standsAt(String(m)) : -1));
    for (const m of text.matchAll(misread)) {
      // "ll." is not taken for an 11: at least one of the digits must have been read as one
      if (m[1] && core.length > 1 && !/\d/.test(m[1])) continue;
      const between = [lower, lower2].some((i) => i >= 0 && i < m.index) || [higher, higher2].some((i) => i > m.index);
      const wrongSide = lower > m.index || (higher >= 0 && higher < m.index);
      if (between && !wrongSide) return 2;
    }
  }
  return new RegExp(`(^|[^0-9A-Za-z])${escaped(core)}(?![0-9A-Za-z])`, "i").test(text) ? 1 : 0;
}

/**
 * Where the exercise really is: the cited page, a neighbour, or nowhere we can see.
 * A model sometimes gives the number printed on the page instead of the page's place in the
 * file; `offset` (file page minus printed page) lets that be put right as well.
 */
function checkExercise(source, page, label, offset = 0) {
  // 0.7 fix: "8 b" (an exercise with a sub-letter) stands where its number "8" stands.
  label = String(label).trim().replace(/^(\d{1,4}(?:\.\d{1,2})?)\s*\(?[a-z]\)?$/i, "$1");
  const count = source.data.pages.length;
  const number = /^\d{1,4}$/.test(String(label).trim()) ? Number(label) : 0;
  // A page's own number in its running head or foot is not an exercise. Without this, the
  // page that starts with "12  1 • Prerequisites" is where exercise 12 gets moved to.
  const text = (p) => {
    const lines = (source.data.pages[p - 1] || "").split("\n");
    if (!number || number !== p - offset) return lines.join("\n");
    const filled = lines.flatMap((line, i) => (line.trim() ? [i] : []));
    const edge = new Set([...filled.slice(0, 2), ...filled.slice(-2)]);
    const pageNumber = new RegExp(`^\\s*${number}(?=\\s|$)|(?:^|\\s)${number}\\s*$`);
    return lines.filter((line, i) => !(edge.has(i) && pageNumber.test(line))).join("\n");
  };
  // A book whose text was recognised from pictures gets the looser reading of numbers.
  const stands = (p) => findLabel(text(p), label, Boolean(source.data.recognised)) === 2;
  if (stands(page)) return { page, state: "confirmed" };
  for (const p of [page + 1, page - 1, page + 2, page - 2, ...(offset ? [page + offset, page + offset + 1, page + offset - 1] : [])]) {
    if (p >= 1 && p <= count && stands(p)) return { page: p, state: "moved" };
  }
  return { page, state: "unconfirmed" };
}

// ------------------------------------------------------------ strategy

async function analyze(exam, { today, daysLeft, minutesTotal, minutesPerDay, solved = [] }, { onProgress, onUsage, onKey, signal, fresh } = {}) {
  const g = gather(exam);
  if (!g.sources.length) throw coded(g.scanned.length ? "scanned" : "noMaterial");
  const { whole, large, budget } = split(g.sources);
  const selection = new Map(whole.map((s) => [s.n, allPages(s)]));

  if (large.length) {
    onProgress?.({ stage: "locate" });
    const perPage = large.reduce((sum, s) => sum + s.m.chars, 0) / large.reduce((sum, s) => sum + s.m.pages, 0);
    const pageBudget = Math.max(8, Math.floor(budget / perPage));
    const found = await ai.ask(
      {
        name: "pages",
        system: P.SYSTEM,
        material: material(g.objectives, large.map(outlineBlock).join("\n\n")),
        prompt: P.locateTask({ exam, pageBudget }),
        schema: P.LOCATE,
        maxTokens: 16000,
        effort: "medium",
        usable: (v) => (v.ranges.length ? "" : "no page ranges"),
      },
      { signal, onUsage, onKey, fresh },
    );
    let room = budget;
    for (const r of found.ranges) {
      const s = large.find((x) => x.n === r.book);
      if (!s) continue;
      const from = clamp(Math.min(r.from, r.to), 1, s.m.pages);
      // One page more at the end: exercise sections tend to run on.
      const to = clamp(Math.max(r.from, r.to) + 1, 1, s.m.pages);
      const have = new Set(selection.get(s.n) || []);
      for (let p = from; p <= to; p++) {
        const size = s.data.pages[p - 1].length;
        if (have.has(p) || size > room) continue;
        have.add(p);
        room -= size;
      }
      selection.set(s.n, [...have].sort((a, b) => a - b));
    }
    if (![...selection.values()].some((pages) => pages.length)) throw coded("noPages");
  }

  onProgress?.({ stage: "strategy" });
  const raw = await ai.ask(
    {
      name: "strategy",
      system: P.SYSTEM,
      material: material(g.objectives, pagesBlock(g.sources, selection)),
      prompt: P.strategyTask({
        exam,
        daysLeft,
        minutesTotal,
        minutesPerDay,
        solved: solved.map((x) => ({ ...x, n: (g.sources.find((src) => src.m.id === x.material) || {}).n })).filter((x) => x.n).map((x) => `book ${x.n} page ${x.page}: ${x.labels.join(", ")}`).join("; "),
      }),
      schema: P.STRATEGY,
      maxTokens: 64000,
      effort: "high",
      // The formula sheet reads the same pages right after: with a key that is cheaper from the provider's cache.
      cache: true,
      usable: (v) => (v.topics.length ? "" : "no topics"),
    },
    { signal, onUsage, onKey, fresh },
  );

  onProgress?.({ stage: "check" });
  const checks = { exercises: 0, confirmed: 0, moved: 0, unconfirmed: 0, rangesDropped: 0 };
  const bySource = new Map(g.sources.map((s) => [s.n, s]));
  const shown = (n, p) => (selection.get(n) || []).includes(p);
  const topics = raw.topics.map((t, i) => {
    const id = "t" + (i + 1);
    const steps = [];
    t.theory.forEach((r) => {
      const s = bySource.get(r.book);
      const from = Math.min(r.from, r.to);
      const to = Math.max(r.from, r.to);
      // A page the model was never shown is a guess: it does not go into the plan.
      if (!s || !shown(r.book, from) || !shown(r.book, to)) return void checks.rangesDropped++;
      steps.push({ id: `${id}/r${steps.length}`, kind: "read", material: s.m.id, from, to, chapter: r.chapter.trim().slice(0, 120), minutes: clamp(r.minutes, 3, 120) });
    });
    const solve = new Map();
    for (const e of t.exercises) {
      const s = bySource.get(e.book);
      if (!s || e.page < 1 || e.page > s.m.pages) {
        checks.rangesDropped++;
        continue;
      }
      checks.exercises++;
      const found = checkExercise(s, e.page, e.label, s.m.offset);
      checks[found.state]++;
      const key = s.m.id + ":" + found.page;
      if (!solve.has(key)) solve.set(key, { kind: "solve", material: s.m.id, page: found.page, labels: [], minutes: 0, unconfirmed: [] });
      const step = solve.get(key);
      const label = e.label.trim().slice(0, 20);
      step.labels.push(label);
      step.minutes += clamp(e.minutes, 2, 60);
      if (found.state === "unconfirmed") step.unconfirmed.push(label);
    }
    [...solve.values()].forEach((step, k) => steps.push({ id: `${id}/s${k}`, ...step }));
    const questions = clamp(t.quiz_questions, 3, 6);
    steps.push({ id: `${id}/q`, kind: "quiz", questions, minutes: Math.max(5, Math.round((questions * 2.5) / 5) * 5) });
    const firstPage = steps.find((s) => s.kind === "read")?.from ?? steps.find((s) => s.kind === "solve")?.page ?? 9999;
    return {
      id,
      title: t.title.trim().slice(0, 140),
      why: t.why.trim(),
      skipCost: t.skip_cost.trim(),
      share: clamp(t.share, 0.01, 1),
      objectives: [...new Set(t.objectives.filter((n) => n >= 0 && n < raw.objectives.length))],
      order: firstPage,
      steps,
    };
  });
  if (!topics.length) throw coded("badOutput", "no topics");
  const weight = topics.reduce((sum, t) => sum + t.share, 0);
  for (const t of topics) t.share = Math.round((t.share / weight) * 1000) / 1000;

  return {
    createdOn: today,
    model: ai.config().model,
    approach: raw.approach.trim(),
    objectives: raw.objectives.map((o) => o.trim()).filter(Boolean),
    objectivesGuessed: !g.objectives,
    topics,
    checks,
    pagesRead: [...selection.values()].reduce((sum, pages) => sum + pages.length, 0),
    // The pages the model was shown, per material: the formula sheet is written from them, and questions fall back on them.
    shown: g.sources.filter((src) => selection.has(src.n)).map((src) => ({ material: src.m.id, pages: selection.get(src.n) })),
    skipped: g.scanned.map((m) => m.title),
  };
}

// ------------------------------------------------------------ summaries

const SUMMARY_CHARS = 120000; // the pages one topic's summary is written from (about 36k tokens)

/**
 * The summary of one topic: the core of its pages in brief, one worked example, what to do, and
 * where the details are. Written from the topic's own pages (what it says to read and the pages
 * of its exercises) and the learning objectives, nothing else. One request.
 */
async function writeSummary(exam, topicId, { onUsage, onKey, signal } = {}) {
  const s = exam.strategy;
  const topic = s.topics.find((t) => t.id === topicId);
  if (!topic) throw coded("unknown");
  const g = gather(exam);
  const selection = topicPages(exam, [topic], g.sources, [], SUMMARY_CHARS);
  if (![...selection.values()].some((pages) => pages.length)) throw coded("noPages");
  const solve = topic.steps.filter((st) => st.kind === "solve");
  const exercises = solve
    .map((st) => {
      const src = g.sources.find((x) => x.m.id === st.material);
      return src ? `book ${src.n} page ${st.page}: ${st.labels.join(", ")}` : "";
    })
    .filter(Boolean)
    .join("; ");
  const raw = await ai.ask(
    {
      name: "summary",
      system: P.SYSTEM,
      material: material(g.objectives, pagesBlock(g.sources, selection)),
      prompt: P.summaryTask({ exam, topic, objectives: topic.objectives.map((i) => s.objectives[i]).filter(Boolean), exercises, langs: contentLangs(exam, g) }),
      schema: P.SUMMARY,
      maxTokens: 8000,
      effort: "medium",
      usable: (v) => (v.core.length ? "" : "no core"),
    },
    { signal, onUsage, onKey },
  );
  const bySource = new Map(g.sources.map((src) => [src.n, src]));
  const shown = (n, p) => (selection.get(n) || []).includes(p);
  const line = (x, max) => String(x || "").replace(/\s+/g, " ").trim().slice(0, max);
  const ex = raw.example || {};
  return {
    // 0.7: small theory steps; a page the model was never shown is left out.
    bites: BITES.clean(raw.bites, { materialOf: (book, page) => (bySource.get(book) && shown(book, page) ? { material: bySource.get(book).m.id, page } : null) }),
    langs: contentLangs(exam, g),
    core: raw.core.map((x) => line(x, 600)).filter(Boolean).slice(0, 8),
    example: ex.task && ex.result ? { task: line(ex.task, 600), steps: (ex.steps || []).map((x) => line(x, 400)).filter(Boolean).slice(0, 6), result: line(ex.result, 300) } : null,
    todo: raw.todo.map((x) => line(x, 300)).filter(Boolean).slice(0, 4),
    // A page the model was never shown is a guess: it is left out.
    pages: raw.pages
      .map((r) => {
        const src = bySource.get(r.book);
        const from = Math.min(r.from, r.to);
        const to = Math.max(r.from, r.to);
        return src && shown(r.book, from) && shown(r.book, to) ? { material: src.m.id, from, to, what: line(r.what, 120) } : null;
      })
      .filter(Boolean)
      .slice(0, 3),
    model: ai.config().model,
  };
}

// ------------------------------------------------------------ the book's exercises in the app

const TASK_CHARS = 60000; // the exercise pages, the pages around them and the book's answers
const expr = require("./expr");
const ANSWER_PAGE = /^\s*(answers?|solutions?|answer key|lösungen|loesungen|ergebnisse|résultats|solutions des exercices)\b/im;
const labelKey = (l) => String(l).toLowerCase().replace(/[\s.)]+/g, "");

/** Do two results of the same task agree? */
function agree(task, other) {
  const near = (a, b) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= Math.max(task.tolerance || 0, Math.abs(b) * 1e-6, 1e-9);
  if (task.type === "number") return near(other.value, task.value);
  if (task.type === "numbers") {
    const a = other.values || [];
    const b = task.values;
    if (a.length !== b.length) return false;
    if (task.ordered) return b.every((v, i) => near(a[i], v));
    const x = [...a].sort((p, q) => p - q);
    return [...b].sort((p, q) => p - q).every((v, i) => near(x[i], v));
  }
  if (task.type === "choice") return other.correct === task.correct;
  if (task.type === "expression") return expr.same(other.expression, task.expression);
  return false;
}

/**
 * The exercises a topic's plan asks for, as tasks in the app: copied from the book word for word,
 * with the result, a hint and the worked solution. Every result is checked before anyone sees it:
 * against the book's own answer where the material has one, else by solving the exercises again
 * in a second request from their text alone, and numbers once more on this Mac from a plain
 * calculation. Only a task whose result holds is "checked"; the others say so. Two requests.
 */
async function writeTasks(exam, topicId, { onUsage, onKey, signal } = {}) {
  const topic = exam.strategy.topics.find((t) => t.id === topicId);
  if (!topic) throw coded("unknown");
  const solve = topic.steps.filter((st) => st.kind === "solve");
  if (!solve.length) return [];
  const g = gather(exam);
  const bySource = new Map(g.sources.map((src) => [src.m.id, src]));
  const wanted = new Map();
  const add = (src, p) => {
    if (!src || p < 1 || p > src.m.pages) return;
    if (!wanted.has(src.n)) wanted.set(src.n, new Set());
    wanted.get(src.n).add(p);
  };
  // The exercise pages first, then the page before (a common instruction) and after (an exercise
  // that runs on), then pages that are the book's answers.
  for (const st of solve) add(bySource.get(st.material), st.page);
  for (const st of solve) [st.page - 1, st.page + 1].forEach((p) => add(bySource.get(st.material), p));
  for (const st of solve) {
    const src = bySource.get(st.material);
    if (src) src.data.pages.forEach((text, i) => ANSWER_PAGE.test(text.slice(0, 400)) && add(src, i + 1));
  }
  let room = TASK_CHARS;
  const selection = new Map();
  for (const [n, pages] of wanted) {
    const src = g.sources.find((x) => x.n === n);
    const keep = [...pages].filter((p) => {
      const size = src.data.pages[p - 1].length;
      if (size > room) return false;
      room -= size;
      return true;
    });
    selection.set(n, keep.sort((a, b) => a - b));
  }
  const exercises = solve
    .map((st) => {
      const src = bySource.get(st.material);
      return src ? `- book ${src.n}, page ${st.page}: ${st.labels.join(", ")}` : "";
    })
    .filter(Boolean)
    .join("\n");
  const raw = await ai.ask(
    {
      name: "tasks",
      system: P.SYSTEM,
      material: material("", pagesBlock(g.sources, selection)),
      prompt: P.tasksTask({ exercises }) + "\n" + P.languageLine(contentLangs(exam, g)),
      schema: P.TASKS,
      maxTokens: 32000,
      effort: "high",
      usable: (v) => (v.tasks.length ? "" : "no tasks"),
    },
    { signal, onUsage, onKey },
  );
  const line = (x, max) => String(x || "").replace(/\s+/g, " ").trim().slice(0, max);
  const seen = new Set();
  const tasks = [];
  for (const r of raw.tasks) {
    const src = g.sources.find((x) => x.n === r.book);
    // Only the exercises of the plan: the step that names this label on this page (or the next).
    const step = src && solve.find((st) => st.material === src.m.id && Math.abs(st.page - r.page) <= 1 && st.labels.some((l) => labelKey(l) === labelKey(r.label)));
    if (!step) continue;
    const label = step.labels.find((l) => labelKey(l) === labelKey(r.label));
    const id = `${step.id}/${labelKey(label) || tasks.length}`;
    if (seen.has(id) || !line(r.prompt, 10)) continue;
    seen.add(id);
    tasks.push({
      id,
      step: step.id,
      material: src.m.id,
      page: step.page,
      label,
      prompt: String(r.prompt).trim().slice(0, 2000),
      figure: r.needs_figure ? { top: 0, bottom: 1 } : null,
      type: r.type,
      value: r.value,
      values: (r.values || []).slice(0, 10),
      ordered: Boolean(r.ordered),
      tolerance: Math.max(0, r.tolerance || 0),
      unit: line(r.unit, 20),
      choices: (r.choices || []).map((c) => line(c, 300)).slice(0, 6),
      correct: r.correct,
      expression: line(r.expression, 200),
      answer: line(r.answer, 300),
      form: line(r.form, 120),
      hint: line(r.hint, 600),
      solution: (r.solution || []).map((x) => line(x, 600)).filter(Boolean).slice(0, 8),
      compute: (r.compute || []).map((x) => line(x, 200)).slice(0, 10),
      bookAnswer: line(r.book_answer, 300),
      // The book's answer counts only where it is really printed: on the page named, in this book.
      answerPage: r.book_answer && printedOn(src, r.answer_page, r.book_answer, label) ? r.answer_page : 0,
      minutes: clamp(r.minutes || 5, 1, 60),
      ...partsOf(r),
    });
  }
  // A task that needs its figure or table shows that part of its page.
  for (const x of tasks.filter((x) => x.figure)) {
    try {
      const lines = await files.pdfLines(files.pdfPath(g.sources.find((s) => s.m.id === x.material).m.hash), x.page, signal);
      x.figure = bandOf(lines, x.label, tasks.filter((y) => y.page === x.page).map((y) => y.label));
    } catch (err) {
      if (err.code === "cancelled") throw err;
    }
  }
  await bookSolutions(exam, tasks, g, signal);
  return confirmTasks(tasks, { exam, signal, onUsage, onKey });
}

// ---- 0.7 (builder A): the content language, from all of the material, not its first page.
const BITES = require("./bites");
const WORDS = require("./words");
/**
 * The languages generated content is written in: ["de"], ["en"], or two shown together
 * (["de", "en"]) when the learning objectives are written in both (an exam set in two languages).
 * `exam.contentLang` ("de", "en", "both") overrides it. Counted over chunks of every page.
 */
function contentLangs(exam, g = gather(exam)) {
  if (exam.contentLang === "both") return ["de", "en"];
  if (exam.contentLang === "de" || exam.contentLang === "en") return [exam.contentLang];
  const count = (texts) => {
    const n = { de: 0, en: 0 };
    for (const text of texts) for (let i = 0; i < text.length && i < 400000; i += 1200) {
      const l = WORDS.language(text.slice(i, i + 1200));
      if (l) n[l]++;
    }
    return n;
  };
  const obj = count([g.objectives || ""]);
  const objTotal = obj.de + obj.en;
  if (objTotal >= 2 && obj.de / objTotal >= 0.25 && obj.en / objTotal >= 0.25) return ["de", "en"];
  const all = count([g.objectives || "", ...g.sources.map((s) => s.data.pages.slice(0, 120).join("\n"))]);
  if (!all.de && !all.en) return [];
  return [all.de >= all.en ? "de" : "en"];
}

// ---- 0.7 (builder A): the book's own solutions for parts tasks, read on this Mac.
const SOL = require("./solutions");
const SOLUTIONS_NAME = /l(ö|oe)sung|solution|answer key/i;
/**
 * For each "parts" task: the solutions behind «Lösung anzeigen» on its page (and the next, where
 * it runs on), else a solutions file (a PDF whose name says so, with the same exercise), matched
 * to the sub-questions by position. Found ones are "book" or "file"; the rest stay the AI's.
 */
async function bookSolutions(exam, tasks, g, signal) {
  const pdfOf = (m) => (m && !m.missing && files.pdfPath(m.hash)) || null;
  const solFiles = exam.materials.filter((m) => SOLUTIONS_NAME.test(m.title || m.name || "") && pdfOf(m));
  for (const x of tasks.filter((t) => t.type === "parts")) {
    const m = exam.materials.find((y) => y.id === x.material);
    const file = pdfOf(m);
    try {
      let bookRows = [];
      if (file) {
        for (const n of [x.page, x.page + 1]) {
          if (n > (m.pages || 1e9)) break;
          const got = await files.pdfSolutions(file, n, signal);
          if (n === x.page) bookRows = got.rows;
          const region = SOL.regionOf(got.rows, n === x.page ? x.label : "");
          if (!region || (n === x.page && !region.found)) continue;
          if (got.hidden.length) SOL.apply(x, SOL.assign(region, got.hidden, got.rows), "book");
          if (n > x.page && !region.found) break;
        }
      }
      // The book is itself a solutions file: the solutions are printed under the sub-questions.
      if (file && solFiles.some((sm) => sm.id === m.id)) {
        for (const n of [x.page, x.page + 1]) {
          if (n > (m.pages || 1e9) || x.parts.every((p) => p.checked !== "none")) break;
          const got = await files.pdfSolutions(file, n, signal);
          const region = SOL.regionOf(got.rows, n === x.page ? x.label : "");
          if (region && (n > x.page || region.found)) SOL.confirmPrinted(x, region);
        }
      }
      for (const sm of solFiles) {
        if (sm.id === x.material) continue;
        if (x.parts.every((p) => p.checked !== "none")) break;
        const src = g.sources.find((s) => s.m.id === sm.id);
        const at = src ? SOL.pageOf(src.data.pages, x) : 0;
        if (!at) continue;
        const got = await files.pdfSolutions(pdfOf(sm), at, signal);
        const region = SOL.regionOf(got.rows, x.label);
        if (region) SOL.apply(x, SOL.assign(region, SOL.extraLines(got.rows, bookRows), got.rows), "file");
      }
    } catch (err) {
      if (err.code === "cancelled") throw err;
    }
  }
}

// ---- 0.7 (builder A): an exercise with sub-questions becomes a "parts" task.
const PARTS = require("./parts");
function partsOf(r) {
  if (r.type !== "parts") return {};
  const parts = PARTS.clean(r.parts, { trusted: true }).map((p) => ({ ...p, solution: p.answer, checked: "none" }));
  // No parts copied: the exercise is solved on paper with its whole solution, as before.
  if (!parts.length) return { type: "paper" };
  return { type: "parts", parts };
}

/**
 * The solutions of tasks that came with a shared exam, checked again on this Mac without an AI:
 * a book's own answer counts where this Mac has the same book and the answer is printed on the
 * page named. Everything else stays "not confirmed" until the person asks for the check.
 */
function recheckLocal(exam) {
  const g = gather(exam);
  let changed = 0;
  for (const t of (exam.strategy && exam.strategy.topics) || []) {
    for (const x of t.tasks || []) {
      if (x.checked !== "none" || !x.bookAnswer || !x.answerPage) continue;
      const src = g.sources.find((s) => s.m.id === x.material);
      if (!src || src.m.missing || src.m.edition === "other") continue;
      if (printedOn(src, x.answerPage, x.bookAnswer, x.label) && bookAgrees(x)) {
        x.checked = "book";
        changed++;
      }
    }
  }
  return changed;
}

/** Text as it can be compared with a page: letters and digits only, minus signs alike, no LaTeX. */
const flat = (t) =>
  String(t || "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/\\(d?frac|tfrac)\{([^{}]*)\}\{([^{}]*)\}/g, "$2/$3")
    .replace(/\\[a-z]+/g, "")
    .replace(/[−–]/g, "-")
    .replace(/[^\p{L}\p{N}/.,-]+/gu, "");

/** A text as tokens to compare: whole numbers (the minus sign and a decimal comma alike), whole words, signs. */
function tokensOf(t) {
  const plain = String(t || "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/\\(d?frac|tfrac)\{([^{}]*)\}\{([^{}]*)\}/g, " $2 / $3 ")
    .replace(/\\[a-z]+/g, " ")
    .replace(/[$\\{}]/g, " ")
    .replace(/[−–]/g, "-")
    .replace(/-\s+(?=\d)/g, "-");
  return (plain.match(/-?\d+(?:[.,]\d+)?|\p{L}+|[^\s\p{L}\p{N}]/gu) || []).map((x) => (/^-?\d/.test(x) ? String(Number(x.replace(",", "."))) : x));
}

/**
 * Is this answer printed on that page of that book (its text, as read on this Mac), as the
 * answer to this exercise? It must stand, whole token by whole token ("4" is not "14" or "4.5"),
 * after the exercise's own label ("3.", "3 a)") and before the next one: a word elsewhere on the
 * page, in a heading say, does not count.
 */
function printedOn(src, page, answer, label) {
  const text = src && Number.isInteger(page) && page >= 1 && page <= src.data.pages.length ? src.data.pages[page - 1] : "";
  const want = tokensOf(String(answer || "").replace(/^\s*\(?[0-9a-z]{1,4}[.)]\s+/i, ""));
  const marks = new Set([".", ")", ":", "("]);
  const lab = tokensOf(label).filter((x) => !marks.has(x));
  if (!text || !want.length || !lab.length) return false;
  const toks = tokensOf(text);
  const startsLabel = (i) => (/^\d+$/.test(toks[i]) || /^\p{L}$/u.test(toks[i])) && [".", ")"].includes(toks[i + 1]);
  const after = (j) => {
    while (marks.has(toks[j] || "")) j++;
    return j;
  };
  for (let i = 0; i < toks.length; i++) {
    // The exercise's label: its number with its mark ("3."), then each further part ("b)")
    // later on, before the next exercise's number.
    if (toks[i] !== lab[0] || !marks.has(toks[i + 1] || "")) continue;
    let j = after(i + 1);
    let found = true;
    for (let k = 1; k < lab.length && found; k++) {
      let f = j;
      while (f < toks.length && !(toks[f] === lab[k] && marks.has(toks[f + 1] || "")) && !(f > j && /^\d+$/.test(toks[f]) && [".", ")"].includes(toks[f + 1]))) f++;
      found = f < toks.length && toks[f] === lab[k];
      j = after(f + 1);
    }
    if (!found) continue;
    let end = j;
    while (end < toks.length && !startsLabel(end)) end++;
    // Brackets do not matter: "(2, −3)" is printed where the page says "2, −3".
    const part = toks.slice(j, end).filter((x) => x !== "(" && x !== ")");
    const bare = want.filter((x) => x !== "(" && x !== ")");
    for (let s = 0; s + bare.length <= part.length; s++) if (bare.length && bare.every((w, n) => part[s + n] === w)) return true;
  }
  return false;
}

/** Is this book here (not waiting for the person's copy, not another edition)? Its source, or null. */
function ownCopy(exam, x) {
  if (!exam) return null;
  const src = gather(exam).sources.find((s) => s.m.id === x.material);
  return src && !src.m.missing && src.m.edition !== "other" ? src : null;
}

/** Does this Mac's own copy of the book confirm the task's result with its printed answer? */
function bookConfirms(exam, x) {
  const src = x.bookAnswer && x.answerPage ? ownCopy(exam, x) : null;
  return Boolean(src && printedOn(src, x.answerPage, x.bookAnswer, x.label) && bookAgrees(x));
}

/**
 * Checks the results of tasks before anyone sees them, and sets `checked` on each: "book" (the
 * book's own answer, printed on the page named, gives the same result), "twice" (a second solving
 * from the task's text alone agrees, and numbers work out the same on this Mac) or "none". One
 * request, for the second solving.
 */
async function confirmTasks(tasks, { exam = null, signal, onUsage, onKey } = {}) {
  const typed = tasks.filter((x) => x.type !== "paper" && x.type !== "parts");
  let again = [];
  if (typed.length) {
    const list = typed.map((x, i) => `${i}. (${x.type}${x.type === "numbers" ? (x.ordered ? ", in order" : ", any order") : ""}${x.type === "choice" ? ": " + x.choices.map((c, k) => `${k}) ${c}`).join("  ") : ""}) ${x.prompt}`).join("\n");
    try {
      again = (
        await ai.ask(
          { name: "results", system: P.SYSTEM, material: "", prompt: P.resultsTask({ tasks: list }), schema: P.RESULTS, maxTokens: 16000, effort: "high", fresh: true },
          { signal, onUsage, onKey },
        )
      ).results;
    } catch (err) {
      if (err.code === "cancelled") throw err;
    }
  }
  for (const x of tasks) {
    const i = typed.indexOf(x);
    const second = i >= 0 ? again.find((r) => r.n === i) : null;
    const computed = x.type === "number" ? [x.value] : x.type === "numbers" ? x.values : null;
    const sums =
      computed && x.compute.length === computed.length
        ? x.compute.map((c) => expr.value(c)).every((v, k) => Number.isFinite(v) && Math.abs(v - computed[k]) <= Math.max(x.tolerance, Math.abs(computed[k]) * 1e-6, 1e-9))
        : !computed;
    // The book's printed answer counts only from this Mac's own copy of the page: never from a file.
    const book = bookConfirms(exam, x);
    if (x.type === "parts") {
      x.checked = x.parts.every((p) => p.checked !== "none") ? (x.parts.some((p) => p.checked === "file") ? "file" : "book") : "none";
      continue;
    }
    x.checked = x.type === "paper" ? "none" : book ? "book" : second && second.sure !== false && agree(x, second) && sums ? "twice" : "none";
  }
  return tasks;
}

/**
 * Where on its page an exercise is printed: from the line that starts with its label to the line
 * where the next exercise starts (or the end of the page). Shares of the page height; the whole
 * page when the label cannot be found.
 */
function bandOf(lines, label, labels) {
  const key = labelKey(label);
  const starts = (l, k) => {
    const m = /^\(?([0-9]{1,3}[a-z]?|[a-z])[.):\s]/i.exec(l.text + " ");
    return m && labelKey(m[1]) === k;
  };
  const at = lines.findIndex((l) => starts(l, key));
  if (at < 0) return { top: 0, bottom: 1 };
  const next = lines.findIndex((l, i) => i > at && /^\(?([0-9]{1,3}[a-z]?)[.):\s]/i.test(l.text + " ") && labels.some((x) => labelKey(x) !== key));
  const top = Math.max(0, lines[at].top - 0.015);
  const bottom = next > at ? Math.min(1, lines[next].top - 0.005) : 1;
  return bottom - top >= 0.06 ? { top, bottom } : { top: 0, bottom: 1 };
}

/** The numbers in a printed answer, in order ("x = 1/2 or x = −2" gives 0.5 and −2). */
function numbersIn(text) {
  const out = [];
  const re = /(^|[^0-9.,])([-−]?\s?\d+(?:[.,]\d+)?)(?:\s*\/\s*(\d+(?:[.,]\d+)?))?/g;
  for (let m; (m = re.exec(text)); ) {
    const a = Number(m[2].replace(/[−\s]/g, (c) => (c === "−" ? "-" : "")).replace(",", "."));
    const b = m[3] ? Number(m[3].replace(",", ".")) : 1;
    if (Number.isFinite(a) && Number.isFinite(b) && b !== 0) out.push(a / b);
  }
  return out;
}

/**
 * Does the book's printed answer give this task's result, without any doubt? Only when the answer
 * names exactly the values asked for (one number for one, all of them for several), the whole
 * choice, or the same expression. An answer with more in it ("A = 5 cm², U = 25 cm") is not clear
 * enough: then the second solving decides.
 */
function bookAgrees(x) {
  const text = String(x.bookAnswer || "").replace(/^\s*\(?[0-9a-z]{1,4}[.)]\s+/i, "");
  const near = (a, b) => Math.abs(a - b) <= Math.max(x.tolerance || 0, Math.abs(b) * 1e-6, 1e-9);
  if (x.type === "number") {
    // "x = 4; y = 7": the value of the quantity the task's own answer names, or nothing.
    const pairs = [...text.matchAll(/([a-zA-Z][a-zA-Z0-9_]*)\s*=\s*([-−]?\s?\d+(?:[.,]\d+)?(?:\s*\/\s*\d+(?:[.,]\d+)?)?)/g)];
    if (pairs.length > 1) {
      const name = (/([a-zA-Z][a-zA-Z0-9_]*)\s*=/.exec(String(x.answer || "").replace(/[$\\]/g, "")) || [])[1];
      const pair = name && pairs.find((p) => p[1] === name);
      const value = pair ? numbersIn(pair[2]) : [];
      return value.length === 1 && near(value[0], x.value);
    }
    const values = numbersIn(text);
    return values.length === 1 && near(values[0], x.value);
  }
  if (x.type === "numbers") {
    const values = numbersIn(text);
    if (values.length !== x.values.length) return false;
    if (x.ordered) return x.values.every((v, i) => near(values[i], v));
    const a = [...values].sort((p, q) => p - q);
    return [...x.values].sort((p, q) => p - q).every((v, i) => near(a[i], v));
  }
  if (x.type === "expression") return expr.compare(text, x.expression) === true;
  if (x.type === "choice") {
    const said = flat(text).replace(/[).]+$/, "");
    const right = flat(x.choices[x.correct] || "");
    const letter = String.fromCharCode(97 + x.correct);
    const others = x.choices.filter((c, k) => k !== x.correct).map(flat);
    return Boolean(right) && (said === right || said === letter || said === String(x.correct + 1)) && !others.includes(said);
  }
  return false;
}

// ------------------------------------------------------------ quizzes

/** The pages a topic's quiz is written from: what it tells the student to read and solve. */
function topicPages(exam, topics, sources, extraKinds = [], limit = QUIZ_CHARS) {
  const byId = new Map(sources.map((s) => [s.m.id, s]));
  const selection = new Map();
  const add = (s, p) => {
    if (!s || p < 1 || p > s.m.pages) return;
    if (!selection.has(s.n)) selection.set(s.n, new Set());
    selection.get(s.n).add(p);
  };
  for (const t of topics) {
    for (const step of t.steps) {
      const s = byId.get(step.material);
      if (step.kind === "read") for (let p = step.from; p <= step.to; p++) add(s, p);
      if (step.kind === "solve") add(s, step.page);
    }
  }
  // A topic whose page references could not be used (a weak model names pages it never saw)
  // is quizzed from everything the strategy was made from, so the questions stay grounded.
  if (!selection.size) for (const shown of exam.strategy.shown || []) shown.pages.forEach((p) => add(byId.get(shown.material), p));
  for (const s of sources) if (extraKinds.includes(s.m.kind) && s.m.chars <= SMALL_SOURCE) allPages(s).forEach((p) => add(s, p));
  // Keep within the budget, page by page in book order.
  let room = limit;
  const out = new Map();
  for (const s of sources) {
    const pages = [...(selection.get(s.n) || [])].sort((a, b) => a - b).filter((p) => {
      const size = s.data.pages[p - 1].length;
      if (size > room) return false;
      room -= size;
      return true;
    });
    if (pages.length) out.set(s.n, pages);
  }
  return out;
}

const tidy = (text) => String(text).toLowerCase().replace(/[\s$\\{}]/g, "").replace(/[.;,]+$/, "");

/**
 * Questions with a result that can be typed, for the final exam (`final`, all topics) or for
 * one topic whose book has no exercises. Returns { key, variant, questions, spare }: `spare`
 * holds further book exercises per topic (checked against the page text), for whoever needs
 * more practice after the exam.
 */
async function writeQuestions(exam, { key, topicIds, count, final = false, variant = 0 }, { onUsage, onKey, signal } = {}) {
  const g = gather(exam);
  const topics = exam.strategy.topics.filter((t) => topicIds.includes(t.id));
  if (!topics.length) throw coded("badOutput", "no topic");
  const selection = topicPages(exam, topics, g.sources, final ? ["oldExam"] : []);
  const number = new Map(g.sources.map((s) => [s.m.id, s.n]));
  const solve = (t) => t.steps.filter((s) => s.kind === "solve");
  const planned = topics.map((t) => `- ${t.title}: ` + (solve(t).map((s) => `book ${number.get(s.material)} page ${s.page}: ${s.labels.join(", ")}`).join("; ") || "none")).join("\n");
  const names = topics.map((t) => ({ title: t.title, objectives: t.objectives.map((n) => exam.strategy.objectives[n]).filter(Boolean) }));
  const raw = await ai.ask(
    {
      name: "questions",
      system: P.SYSTEM,
      material: material("", pagesBlock(g.sources, selection)),
      prompt: P.questionsTask({ topics: names, count, final, variant, planned, hasOldExam: g.sources.some((s) => s.m.kind === "oldExam" && selection.has(s.n)) }),
      schema: P.QUESTIONS,
      maxTokens: 48000,
      effort: "medium",
      cache: true,
      usable: (v) => (v.questions.length ? "" : "no questions"),
    },
    { signal, onUsage, onKey },
  );
  const bySource = new Map(g.sources.map((s) => [s.n, s]));
  const questions = raw.questions.map((q, i) => {
    const topic = topics[clamp(q.topic, 0, topics.length - 1)];
    const source = bySource.get(q.book);
    const cited = source && (selection.get(q.book) || []).includes(q.page);
    const fallback = topic.steps.find((s) => s.kind === "read");
    const choices = q.choices.map((c) => c.trim()).filter(Boolean);
    const values = q.values.filter(Number.isFinite);
    // A question whose fields do not fit its type is asked as text: still only for the result.
    let type = q.type;
    if (type === "choice" && !(choices.length >= 2 && q.correct >= 0 && q.correct < choices.length)) type = "text";
    if (type === "numbers" && values.length === 1) type = "number";
    if (type === "numbers" && !values.length) type = "text";
    if (type === "number" && !Number.isFinite(q.type === "numbers" ? values[0] : q.value)) type = "text";
    const value = q.type === "numbers" ? values[0] : q.value;
    const size = type === "number" ? Math.abs(value) : Math.max(0, ...values.map(Math.abs));
    const unit = q.unit.trim().slice(0, 20);
    const answer =
      q.answer.trim() || (type === "number" ? `${answers.show(value)} ${unit}`.trim() : type === "numbers" ? values.map(answers.show).join("; ") : type === "choice" ? choices[q.correct] : "");
    if (type === "text" && !answer) return null;
    return {
      id: `${key}/k${i}`,
      topicId: topic.id,
      type,
      prompt: q.prompt.trim(),
      ...(type === "number" ? { value, unit } : {}),
      ...(type === "numbers" ? { values, unit } : {}),
      // A tolerance wider than a twentieth of the value would let wrong results through.
      ...(type === "number" || type === "numbers" ? { tolerance: clamp(q.tolerance || 0, 0, Math.max(size * 0.05, 0.5)) } : {}),
      ...(type === "choice" ? { choices, correct: q.correct } : {}),
      answer,
      solution: q.solution.trim(),
      points: clamp(q.points, 1, 3),
      // Only a page that was really in front of the model is offered as "open the book here".
      material: cited ? source.m.id : fallback ? fallback.material : null,
      page: cited ? q.page : fallback ? fallback.from : null,
    };
  }).filter(Boolean);
  if (!questions.length) throw coded("badOutput", "no questions");

  const spare = {};
  for (const e of raw.more) {
    const topic = topics[e.topic];
    const s = bySource.get(e.book);
    const label = e.label.trim().slice(0, 20);
    if (!topic || !s || !label || e.page < 1 || e.page > s.m.pages) continue;
    const found = checkExercise(s, e.page, label, s.m.offset);
    if (found.state === "unconfirmed") continue; // only exercises that can be seen on the page
    if (solve(topic).some((st) => st.material === s.m.id && st.labels.includes(label))) continue;
    const list = (spare[topic.id] = spare[topic.id] || []);
    if (list.reduce((sum, x) => sum + x.labels.length, 0) >= 3) continue;
    let step = list.find((x) => x.material === s.m.id && x.page === found.page);
    if (!step) list.push((step = { material: s.m.id, page: found.page, labels: [], minutes: 0 }));
    if (!step.labels.includes(label)) {
      step.labels.push(label);
      step.minutes += clamp(e.minutes, 2, 60);
    }
  }
  return { key, final, variant, topicIds: topics.map((t) => t.id), questions, spare };
}

/**
 * Marks what was typed. A choice is decided here. A number, or a set of numbers, that this Mac
 * reads as the expected one is right, at once and for certain. Everything else goes to the
 * model in one request, told to look at the result only: results that are not numbers, and
 * numbers this Mac could not match, because "wrong" from a comparison of notations is not
 * certain enough to cost someone a topic. Returns { [question id]: { points, max, note, by } },
 * `by` saying who decided ("here" or "model").
 */
async function mark(questions, typed, { onUsage, onKey, signal } = {}) {
  const out = {};
  const open = [];
  for (const q of questions) {
    const given = typed[q.id];
    const text = typeof given === "string" ? given.trim() : "";
    let right = null;
    if (q.type === "choice") right = given === q.correct;
    else if (!text) right = false;
    else if (q.type === "number") right = answers.numberRight(text, q.value, q.tolerance) || null;
    else if (q.type === "numbers") right = answers.numbersRight(text, q.values, q.tolerance) || null;
    else if (tidy(text) === tidy(q.answer)) right = true;
    if (right === null) open.push({ n: open.length, q, text: text.slice(0, 2000) });
    else out[q.id] = { points: right ? q.points : 0, max: q.points, note: "", by: "here" };
  }
  if (open.length) {
    const raw = await ai.ask(
      {
        name: "marks",
        system: P.SYSTEM,
        prompt: P.gradeTask({ items: open.map((x) => ({ n: x.n, points: x.q.points, prompt: x.q.prompt, answer: x.q.answer, typed: x.text })) }),
        schema: P.GRADE,
        maxTokens: 16000,
        effort: "medium",
        usable: (v) => (open.every((x) => v.results.some((r) => r.n === x.n)) ? "" : "a result is missing"),
      },
      { signal, onUsage, onKey },
    );
    for (const x of open) {
      const r = raw.results.find((y) => y.n === x.n);
      const points = clamp(r.points, 0, x.q.points);
      out[x.q.id] = { points, max: x.q.points, note: points < x.q.points ? r.note.trim() : "", by: "model" };
    }
  }
  return out;
}

// ------------------------------------------------------------ formula sheet and helper

/** The pages the strategy was made from, as material: what the formula sheet is written from. */
function shownMaterial(exam, limit) {
  const g = gather(exam);
  const byId = new Map(g.sources.map((s) => [s.m.id, s]));
  const selection = new Map();
  let room = limit;
  for (const shown of exam.strategy.shown || []) {
    const s = byId.get(shown.material);
    if (!s) continue;
    const pages = shown.pages.filter((p) => {
      const size = (s.data.pages[p - 1] || "").length;
      if (p < 1 || p > s.m.pages || size > room) return false;
      room -= size;
      return true;
    });
    if (pages.length) selection.set(s.n, pages);
  }
  // An exam from before "shown" was kept: fall back on the pages its steps name.
  if (!selection.size) for (const [n, pages] of topicPages(exam, exam.strategy.topics, g.sources)) selection.set(n, pages);
  return { g, selection, text: material(g.objectives, pagesBlock(g.sources, selection)) };
}

/**
 * The formulas this exam needs, per topic, each with the page it stands on:
 * [{ topicId, formulas: [{ name, latex, note, material, page }] }].
 */
async function writeFormulas(exam, { onUsage, onKey, signal } = {}) {
  const topics = exam.strategy.topics;
  // The same pages, in the same order, as the strategy read: a provider that caches has them already.
  const { g, selection, text } = shownMaterial(exam, SOURCE_CHARS);
  const bySource = new Map(g.sources.map((s) => [s.n, s]));
  const raw = await ai.ask(
    { name: "formulas", system: P.SYSTEM, material: text, prompt: P.formulasTask({ exam, topics }), schema: P.FORMULAS, maxTokens: 32000, effort: "medium", cache: true },
    { signal, onUsage, onKey },
  );
  return raw.groups
    .filter((group) => topics[group.topic] && group.formulas.length)
    .map((group) => ({
      topicId: topics[group.topic].id,
      formulas: group.formulas.slice(0, 8).map((f) => {
        // Only a page that was really in front of the model becomes a link.
        const seen = bySource.get(f.book) && (selection.get(f.book) || []).includes(f.page);
        return { name: f.name.trim(), latex: f.latex.trim().replace(/^\$+|\$+$/g, ""), note: f.note.trim(), material: seen ? bySource.get(f.book).m.id : null, page: seen ? f.page : null };
      }),
    }));
}

/** A long table of contents, thinned out evenly until it fits. */
function fitted(block, limit) {
  if (block.length <= limit) return block;
  const lines = block.split("\n");
  const keep = Math.max(1, Math.ceil(block.length / limit));
  return lines.filter((line, i) => i === 0 || i === lines.length - 1 || i % keep === 0).join("\n");
}

/**
 * An answer to a question about this exam, with the pages it points to:
 * { answer, pages: [{ material, page, what }] }. The pages for the question are picked here,
 * by a search through the whole text of every book; only those are sent.
 * `earlier`: the last questions and answers of the conversation, `now`: the step that is up.
 */
async function help(exam, question, { earlier = [], now = "" } = {}, { onUsage, onKey, signal } = {}) {
  const g = gather(exam);
  const asked = String(question).slice(0, 1000);
  const bySource = new Map(g.sources.map((s) => [s.n, s]));
  const number = new Map(g.sources.map((s) => [s.m.id, s.n]));
  const topics = exam.strategy.topics;
  const plan = topics
    .map((t) => `- ${t.title}: ` + t.steps.filter((s) => s.kind !== "quiz").map((s) => (s.kind === "read" ? `read book ${number.get(s.material)} pages ${s.from}-${s.to}` : `solve book ${number.get(s.material)} page ${s.page}: ${s.labels.join(", ")}`)).join("; "))
    .join("\n");

  // The pages: the best matches in the whole text, the page after each of the best three
  // (sections run on), and the pages of a topic the question names.
  const wanted = [];
  const want = (n, page) => {
    const s = bySource.get(n);
    if (s && page >= 1 && page <= s.m.pages && !wanted.some((w) => w.n === n && w.page === page)) wanted.push({ n, page });
  };
  const hits = search.rank(g.sources.map((s) => ({ n: s.n, hash: s.m.hash, pages: s.data.pages })), [asked, ...earlier.slice(-1).map((e) => e.question)].join(" "), 10);
  hits.slice(0, 3).forEach((h) => (want(h.n, h.page), want(h.n, h.page + 1)));
  const askedWords = new Set(search.words(asked));
  for (const t of topics) {
    const title = search.words(t.title);
    if (!title.length || title.filter((w) => askedWords.has(w)).length < Math.min(2, title.length)) continue;
    for (const st of t.steps) if (st.kind === "solve") want(number.get(st.material), st.page);
    for (const st of t.steps) if (st.kind === "read") want(number.get(st.material), st.from);
  }
  hits.forEach((h) => want(h.n, h.page));
  const selection = new Map();
  let room = HELP_CHARS;
  for (const w of wanted) {
    const size = bySource.get(w.n).data.pages[w.page - 1].length;
    if (size > room) continue;
    room -= size;
    selection.set(w.n, [...(selection.get(w.n) || []), w.page].sort((a, b) => a - b));
  }

  const stable = material(g.objectives, g.sources.map((s) => fitted(outlineBlock(s), OUTLINE_CHARS / g.sources.length)).join("\n\n") + `\n\n<plan>\n${plan}\n</plan>`);
  const raw = await ai.ask(
    {
      name: "help",
      system: P.SYSTEM,
      // Objectives, tables of contents and plan stay the same from question to question: a provider that caches reads them once.
      material: stable,
      prompt: P.helpTask({
        exam,
        question: asked,
        pages: pagesBlock(g.sources, selection),
        now,
        earlier: earlier.slice(-3).map((e) => `Student: ${String(e.question).slice(0, 300)}\nAnswer: ${String(e.answer).slice(0, 600)}`).join("\n"),
      }),
      schema: P.HELP,
      maxTokens: 16000,
      effort: "low",
      cache: true,
    },
    { signal, onUsage, onKey },
  );
  // A page may be linked when it was sent, or when a table of contents or the plan names it.
  const known = (n, page) => {
    const s = bySource.get(n);
    if (!s || page < 1 || page > s.m.pages) return false;
    if ((selection.get(n) || []).includes(page) || s.data.outline.some((o) => o.page === page)) return true;
    return topics.some((t) => t.steps.some((st) => number.get(st.material) === n && (st.kind === "solve" ? st.page === page : st.kind === "read" && page >= st.from && page <= st.to)));
  };
  return {
    answer: raw.answer.trim(),
    pages: raw.pages
      .filter((p) => known(p.book, p.page))
      .slice(0, 6)
      .map((p) => ({ material: bySource.get(p.book).m.id, page: p.page, what: p.what.trim().slice(0, 60) })),
    searched: [...selection.values()].reduce((sum, pages) => sum + pages.length, 0),
  };
}


// ------------------------------------------------------------ 0.8: the learning path

const COURSE = require("./course");
const COURSE_CHARS = 90000; // the pages one round is written from

/** Every text in a value with ß written as ss (Swiss spelling). */
function swissText(v) {
  if (typeof v === "string") return v.replace(/ß/g, "ss");
  if (Array.isArray(v)) return v.map(swissText);
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, swissText(x)]));
  return v;
}

/** A topic's own summary (from a shared file, or made earlier) as material, when its pages cannot be read here. */
function summaryBlock(topic) {
  const sum = topic.summary;
  if (!sum) return "";
  const lines = [
    ...(sum.core || []),
    ...(sum.bites || []).flatMap((x) => [x.title, x.text, ...(x.checks || []).map((c) => `${c.question} – ${c.answer}`)]),
    ...(sum.example ? [sum.example.task, ...(sum.example.steps || []), sum.example.result] : []),
  ].filter(Boolean);
  return lines.length ? `<book n="0" kind="notes" title=${JSON.stringify(topic.title)} pages="1">\n${lines.join("\n")}\n</book>` : "";
}

/** A step of a round, short, with its right answer: what the mock exam and the cheat sheet are written from. */
function digestStep(x) {
  const strip = (v) => String(v || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 400);
  const out = { t: x.t, q: x.q || x.title };
  if (x.t === "mc") out.answer = x.opts[x.a];
  if (x.t === "multi") out.answer = x.a.map((i) => x.opts[i]);
  if (x.t === "match") out.answer = x.items.map((it) => `${it.s} → ${(it.opts || x.opts)[it.a]}`);
  if (x.t === "pairs") out.answer = x.pairs.map((p) => `${p[0]} = ${p[1]}`);
  if (x.t === "order") out.answer = x.items;
  if (x.t === "gap") out.answer = x.text.replace(/\{(\d+)\}/g, (_, n) => `[${x.words[n]}]`);
  if (x.t === "hunt") out.answer = x.sents.filter((y) => y.bad).map((y) => `${y.s} → ${y.fix}`);
  if (x.t === "recall") out.answer = x.items.map((y) => y.name);
  if (x.t === "write") out.answer = strip(x.model);
  if (x.t === "card") out.answer = strip(x.body);
  if (x.why) out.why = strip(x.why);
  return out;
}

/**
 * The learning path for an exam with a strategy: one round per topic (about the topic's share
 * of the time), written from the topic's pages (or its summary when the pages are not here),
 * then the mock exam and the cheat sheet, written from the rounds. `minutesTotal`: the person's
 * time; the course takes at most that (and at most 4 hours). `onRound(done, total)` while it works.
 * A round that fails is left out; the course needs at least one.
 */
async function writeCourse(exam, { minutesTotal, today = "", onRound } = {}, { onUsage, onKey, signal } = {}) {
  const s = exam.strategy;
  if (!s || !s.topics.length) throw coded("noStrategy");
  const g = gather(exam);
  const langs = contentLangs(exam, g);
  const swiss = exam.scale === "ch" && (langs[0] || "de") === "de";
  const topics = [...s.topics].sort((a, b) => (a.order ?? 0) - (b.order ?? 0)).slice(0, 10);
  const budget = COURSE.budgetOf(minutesTotal, topics.map((t) => t.share));
  const objectives = s.objectives.slice(0, 16);
  const lzIds = objectives.map((_, i) => `o${i + 1}`);
  const bySource = new Map(g.sources.map((src) => [src.n, src]));
  const rounds = [];
  let lastError = null;
  for (let i = 0; i < topics.length; i++) {
    if (onRound) onRound(i, topics.length + 1);
    const topic = topics[i];
    const selection = topicPages(exam, [topic], g.sources, ["notes", "oldExam", "slides"], COURSE_CHARS);
    const body = pagesBlock(g.sources, selection) || summaryBlock(topic);
    if (!body) continue;
    // 0.8.1: the round's minutes include reading its explanation first (1 or 2 of them)
    const minutes = budget.rounds[i];
    const introMinutes = minutes >= 9 ? 2 : 1;
    const steps = Math.max(3, Math.min(12, Math.round((minutes - introMinutes) / 1.7)));
    try {
      let raw = await ai.ask(
        {
          name: "course",
          system: P.SYSTEM,
          material: material(g.objectives, body),
          prompt: P.courseRoundTask({
            exam,
            topic,
            round: i + 1,
            rounds: topics.length,
            others: topics.filter((t) => t !== topic).map((t) => t.title),
            objectives,
            cover: (topic.objectives || []).filter((n) => n < objectives.length),
            minutes,
            introMinutes,
            steps,
            langs,
            swiss,
            taken: rounds.flatMap((r) => r.steps.map((st) => String(st.q || st.title || "").slice(0, 140))).slice(0, 80),
          }),
          schema: COURSE.ROUND,
          maxTokens: 20000,
          effort: "medium",
          usable: (v) => (v.steps.length ? "" : "no steps"),
        },
        { signal, onUsage, onKey },
      );
      if (swiss) raw = swissText(raw);
      const shown = (n, p) => (selection.get(n) || []).includes(p);
      const list = raw.steps
        .map((x) => COURSE.fromModel(x, lzIds))
        .filter(Boolean)
        .map((st) => {
          // a page the model was never shown is a guess: left out
          const src = st.src && bySource.get(st.src.material) && shown(st.src.material, st.src.page) ? { material: bySource.get(st.src.material).m.id, page: st.src.page } : null;
          const { src: _, ...rest } = st;
          return src ? { ...rest, src } : rest;
        });
      // a step an earlier round already asks (the same question, or the same teacher's task) is left out
      const key = (st) => String(st.q || st.title || "").toLowerCase().replace(/[^a-z0-9äöü]+/g, " ").trim().slice(0, 90);
      const asked = new Set(rounds.flatMap((r) => r.steps.map(key)));
      rounds.push({ id: `r${i + 1}`, title: raw.title || topic.title, sub: raw.sub, minutes, intro: COURSE.introFromModel(raw.intro), steps: list.filter((st) => !asked.has(key(st))), topic: topic.id });
    } catch (err) {
      if (err.code === "cancelled") throw err;
      lastError = err;
    }
  }
  const ids = new Map(exam.materials.map((m) => [m.id, m]));
  const materialOf = (id, page) => (ids.has(id) && Number.isInteger(page) && page >= 1 && page <= (ids.get(id).pages || 1) ? { material: id, page } : null);
  const first = COURSE.clean({ lz: objectives.map((text, i) => ({ id: lzIds[i], text })), rounds }, { materialOf });
  if (!first) throw lastError || coded("noCourse");
  // The mock exam and the cheat sheet, from what the rounds teach.
  let mock = null;
  let spick = "";
  if (onRound) onRound(topics.length, topics.length + 1);
  try {
    const digest = first.rounds.map((r) => ({ round: r.title, ...(r.intro ? { explained: introText(r.intro) } : {}), steps: r.steps.map(digestStep) }));
    let raw = await ai.ask(
      {
        name: "courseFinish",
        system: P.SYSTEM,
        material: material(g.objectives, `<course>\n${JSON.stringify(digest)}\n</course>`),
        prompt: P.courseFinishTask({ exam, objectives, minutes: budget.mock, langs, swiss, scale: exam.scale }),
        schema: COURSE.FINISH,
        maxTokens: 20000,
        effort: "medium",
        usable: (v) => (v.mock.steps.length ? "" : "no mock exam"),
      },
      { signal, onUsage, onKey },
    );
    if (swiss) raw = swissText(raw);
    mock = { title: raw.mock.title, sub: raw.mock.sub, note: raw.mock.note, minutes: budget.mock, steps: raw.mock.steps.map((x) => COURSE.fromModel(x, lzIds)).filter(Boolean).map(({ src, ...rest }) => rest) };
    spick = COURSE.spickHtml(raw.spick);
  } catch (err) {
    if (err.code === "cancelled") throw err;
  }
  const course = COURSE.clean(
    { id: require("crypto").randomUUID(), exam: { title: exam.name, day: exam.date, budget: budget.total }, lz: first.lz, rounds: first.rounds, mock, spick, made: today, model: ai.config().model, langs },
    { materialOf },
  );
  // which topic a round came from (for the book and the plan)
  course.rounds.forEach((r) => {
    const from = rounds.find((x) => x.id === r.id);
    if (from) r.topic = from.topic;
  });
  return course;
}

/** A round's explanation as plain text (for the requests that build on it). */
const introText = (intro) => `${intro.title}: ${String(intro.body).replace(/<\/(p|h3|div|tr|li)>|<br>/g, " · ").replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/\s+/g, " ").replace(/( · )+/g, " · ").trim()}`.slice(0, 2500);

/**
 * 0.8.1: an explanation for every round of a course that has none yet (a course made by 0.8.0):
 * one request per round, from the round's pages (or its topic's summary; a course without a
 * strategy: only from its steps) and the round's steps with their answers, so it explains what
 * the questions test. Nothing else of the course changes, and each round keeps its minutes (the
 * person's time stays as planned). Resolves to { round id: intro }; a round that fails is left
 * without one, none at all is an error.
 */
async function writeIntros(exam, course, { onRound } = {}, { onUsage, onKey, signal } = {}) {
  const todo = course.rounds.filter((r) => !r.intro);
  const g = gather(exam);
  const langs = Array.isArray(course.langs) && course.langs.length ? course.langs : contentLangs(exam, g);
  const swiss = exam.scale === "ch" && (langs[0] || "de") === "de";
  const topics = exam.strategy ? exam.strategy.topics : [];
  const out = {};
  let lastError = null;
  for (let i = 0; i < todo.length; i++) {
    if (onRound) onRound(i, todo.length);
    const r = todo[i];
    const topic = topics.find((t) => t.id === r.topic);
    const pages = topic ? pagesBlock(g.sources, topicPages(exam, [topic], g.sources, ["notes", "oldExam", "slides"], COURSE_CHARS)) || summaryBlock(topic) : "";
    const steps = `<round>\n${JSON.stringify({ round: r.title, steps: r.steps.map(digestStep) })}\n</round>`;
    const check = (v) => COURSE.cleanIntro(COURSE.introFromModel(v.intro), r.title);
    try {
      let raw = await ai.ask(
        {
          name: "courseIntro",
          system: P.SYSTEM,
          material: material(g.objectives, [pages, steps].filter(Boolean).join("\n\n")),
          prompt: P.courseIntroTask({ exam, title: r.title, sub: r.sub, round: course.rounds.indexOf(r) + 1, rounds: course.rounds.length, minutes: r.minutes >= 9 ? 2 : 1, langs, swiss }),
          schema: COURSE.INTRO_ONLY,
          maxTokens: 12000,
          effort: "medium",
          usable: (v) => (check(v) ? "" : "no explanation"),
        },
        { signal, onUsage, onKey },
      );
      if (swiss) raw = swissText(raw);
      const intro = check(raw);
      if (intro) out[r.id] = intro;
    } catch (err) {
      if (err.code === "cancelled") throw err;
      lastError = err;
    }
  }
  if (todo.length && !Object.keys(out).length) throw lastError || coded("noIntro");
  return out;
}

module.exports = { writeCourse, writeIntros, contentLangs, estimate, analyze, writeSummary, writeTasks, confirmTasks, recheckLocal, printedOn, bookConfirms, agree, bookAgrees, bandOf, writeQuestions, mark, writeFormulas, help, findLabel, checkExercise, gather };

// ------------------------------------------------------------ 0.7 (builder B): for src/cards.js and src/exam.js
module.exports.internals = { gather, topicPages, pagesBlock, material, checkExercise, tidy, digestStep, summaryBlock, swissText };
