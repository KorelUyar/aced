// Checks for 0.8: the learning path (src/course.js, engine.writeCourse, sharing, the data file).
//
//   node_modules/.bin/electron scripts/test-08.js
//
// - the golden course (scripts/fixtures/course-gp.js, a hand-made course for a history exam, written on
//   2026-12-07) passes the checks unchanged: every step, every field.
// - Broken answers from a model are dropped step by step, with a reason; nothing unsafe gets through.
// - writeCourse with a stand-in model: rounds by the topics' share of the time, pages only where
//   the model was shown them, Swiss spelling, a round that fails is left out.
// - The course travels in an Aced file (the progress never does); a 0.7 data file is copied once.
const { app } = require("electron");
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { quiet } = require("./hidden");

quiet();
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "aced-08-"));
app.setPath("userData", scratch);
app.on("window-all-closed", () => {});

let passed = 0;
let failed = 0;
const ok = (value, message) => {
  if (value) passed++;
  else {
    failed++;
    console.log("FAIL", message);
  }
};
const same = (a, b, message) => {
  try {
    assert.deepStrictEqual(a, b);
    passed++;
  } catch {
    failed++;
    console.log("FAIL", message, "\n  got     ", JSON.stringify(a).slice(0, 400), "\n  expected", JSON.stringify(b).slice(0, 400));
  }
};
const tests = [];
const test = (fn) => tests.push(fn);

const C = require("../src/course");
const { goldenCourse } = require("./fixtures/course-gp");
const GOLDEN = goldenCourse();
if (!GOLDEN) console.log("SKIP the golden course is not on this Mac (see scripts/fixtures/course-gp.js): its checks are left out");
const gp = () => JSON.parse(JSON.stringify(GOLDEN));
// a step with its keys in one order and its rich text with single spaces, to compare
const canon = (x) =>
  JSON.parse(
    JSON.stringify(x, (k, v) => {
      // the same HTML: single spaces, and a bare & written as &amp; (as it must be)
      if (typeof v === "string" && ["why", "model", "body", "spick"].includes(k)) return v.replace(/\s+/g, " ").replace(/&amp;/g, "&").trim();
      if (v && typeof v === "object" && !Array.isArray(v)) return Object.fromEntries(Object.keys(v).sort().map((key) => [key, v[key]]));
      return v;
    }),
  );

// ---- the golden course, unchanged
test(() => {
  if (!GOLDEN) return;
  const raw = gp();
  const dropped = [];
  const c = C.clean(raw, { dropped });
  same(dropped, [], "no step of the golden course is dropped");
  same(c.rounds.length, 8, "eight rounds");
  same(c.rounds.map((r) => r.steps.length), raw.rounds.map((r) => r.steps.length), "every step of every round");
  same(c.mock.steps.length, 11, "the mock exam's eleven tasks");
  same(c.mock.steps.reduce((a, s) => a + s.points, 0), 46, "46 points");
  raw.rounds.forEach((r, i) => r.steps.forEach((s, j) => same(canon(c.rounds[i].steps[j]), canon(s), `round ${r.id} step ${j + 1} (${s.t}) unchanged`)));
  raw.mock.steps.forEach((s, j) => same(canon(c.mock.steps[j]), canon(s), `mock task ${j + 1} unchanged`));
  same(c.lz.map((l) => l.id), raw.lz.map((l) => l.id), "the learning objectives");
  same(canon({ spick: c.spick }), canon({ spick: raw.spick }), "the cheat sheet, tags and all");
  same([...new Set(c.rounds.flatMap((r) => r.steps.map((s) => s.t)))].sort(), C.TYPES.slice().sort(), "all ten step types are in it");
});

// ---- broken answers from a model
test(() => {
  const ctx = { lz: new Set(["o1"]), materialOf: (m, p) => (m === "m1" && p <= 10 ? { material: m, page: p } : null) };
  const bad = [
    [{ t: "mc", q: "?", opts: ["a", "b"], a: 2 }, "mc answer"],
    [{ t: "mc", q: "?", opts: ["a", "A"], a: 0 }, "mc options"],
    [{ t: "mc", q: "", opts: ["a", "b"], a: 0 }, "no question"],
    [{ t: "multi", q: "?", opts: ["a", "b", "c"], a: [0, 1, 2] }, "multi answers"],
    [{ t: "match", q: "?", opts: ["x", "y"], items: [{ s: "s", a: 3 }] }, "match item answer"],
    [{ t: "match", q: "?", items: [{ s: "s", a: 0 }] }, "match without options"],
    [{ t: "pairs", q: "?", pairs: [["a", "1"], ["a", "2"]] }, "pairs not unique"],
    [{ t: "pairs", q: "?", pairs: [["a", "1"]] }, "pairs"],
    [{ t: "order", q: "?", items: ["x", "x"] }, "order"],
    [{ t: "gap", q: "?", text: "A {0} and {0}", words: ["b", "c"] }, "gap placeholders"],
    [{ t: "gap", q: "?", text: "A {0} {1}", words: ["b"] }, "gap placeholders"],
    [{ t: "hunt", q: "?", sents: [{ s: "a" }, { s: "b", bad: true }, { s: "c" }] }, "hunt without fix"],
    [{ t: "hunt", q: "?", sents: [{ s: "a" }, { s: "b" }, { s: "c" }] }, "hunt"],
    [{ t: "recall", q: "?", items: [{ name: "x", keys: ["ab"] }] }, "recall item"],
    [{ t: "write", q: "?", rubric: [], model: "m" }, "write"],
    [{ t: "card", title: "", body: "x" }, "empty card"],
    [{ t: "video", q: "?" }, "type"],
    [null, "type"],
  ];
  for (const [step, reason] of bad) same(C.cleanStep(step, ctx)[1], reason, `dropped: ${reason} (${JSON.stringify(step).slice(0, 60)})`);
  // what is kept is safe
  const [x] = C.cleanStep({ t: "mc", q: "<img src=x onerror=alert(1)>Frage", opts: ["<b>a</b>", "b"], a: 0, why: '<script>alert(1)</script><b onclick="x">fett</b> **stark** <a href="javascript:1">link</a> 2 < 3', lz: "o9", src: { material: "m1", page: 99 } }, ctx);
  same(x.why, "alert(1)<b>fett</b> <b>stark</b> link 2 &lt; 3", "rich text: allowed tags without attributes, the rest as text");
  ok(!("lz" in x) && !("src" in x), "an unknown objective and a page outside the material are left out");
  same(x.q, "<img src=x onerror=alert(1)>Frage", "plain fields stay text (the player escapes them)");
  same(C.cleanStep({ t: "mc", q: "?", opts: ["a", "b"], a: 1, lz: "o1", src: { material: "m1", page: 3 } }, ctx)[0], { t: "mc", q: "?", opts: ["a", "b"], a: 1, lz: "o1", src: { material: "m1", page: 3 } }, "objective and page kept where they exist");
  same(C.rich('<ol class="pillars" style="x"><li>a</ol><p class="evil">b</p>'), '<ol class="pillars"><li>a</li></ol><p>b</p>', "classes from the short list only, tags closed");
  ok(C.rich("x".repeat(5000), 300).length <= 300, "long rich text is cut to its limit");
  // a whole course: rounds without playable steps go, the mock exam needs two tasks
  const c = C.clean({ lz: [{ id: "o1", text: "Z" }, { id: "__proto__", text: "bad" }], rounds: [{ id: "r1", title: "A", steps: [{ t: "card", title: "t", body: "b" }] }, { id: "r2", title: "B", steps: [{ t: "mc", q: "?", opts: ["a", "b"], a: 0 }] }], mock: { steps: [{ t: "mc", q: "?", opts: ["a", "b"], a: 0 }] } });
  same([c.rounds.map((r) => r.id), c.mock, c.lz.length], [["r2"], null, 1], "a round of cards only, a mock exam of one task and a bad id are dropped");
  same(C.clean({ rounds: [] }), null, "no rounds: no course");
});

// ---- the flat shape the model writes, turned into steps
test(() => {
  const E = { lz: -1, q: "", title: "", body: "", opts: [], a: 0, answers: [], items: [], pairs: [], order: [], text: "", words: [], extra: [], sents: [], seconds: 0, recall: [], rubric: [], model: "", why: "", points: 0, book: 0, page: 0 };
  const m = (x) => C.fromModel({ ...E, ...x }, ["o1", "o2"]);
  const ctx = { lz: new Set(["o1", "o2"]) };
  const play = (x) => C.cleanStep(m(x), ctx)[0];
  ok(play({ t: "mc", q: "?", opts: ["a", "b", "c"], a: 2, lz: 1 }).lz === "o2", "mc with its objective");
  same(play({ t: "multi", q: "?", opts: ["a", "b", "c", "d"], answers: [3, 1] }).a, [1, 3], "multi: the right ones");
  same(play({ t: "match", q: "?", opts: ["x", "y"], items: [{ s: "1", a: 1, opts: [] }] }).items, [{ s: "1", a: 1 }], "match with shared options");
  same(play({ t: "match", q: "?", opts: [], items: [{ s: "1", a: 0, opts: ["p", "q"] }] }).items, [{ s: "1", a: 0, opts: ["p", "q"] }], "match with options per row");
  same(play({ t: "pairs", q: "?", pairs: [{ left: "a", right: "1" }, { left: "b", right: "2" }] }).pairs, [["a", "1"], ["b", "2"]], "pairs");
  same(play({ t: "order", q: "?", order: ["1", "2", "3"] }).items, ["1", "2", "3"], "order");
  same(play({ t: "gap", q: "?", text: "{0} und {1}", words: ["a", "b"], extra: ["c", "a"] }).extra, ["c"], "gap: an extra word that is also an answer is dropped");
  same(play({ t: "hunt", q: "?", sents: [{ s: "a", bad: false, fix: "" }, { s: "b", bad: true, fix: "B" }, { s: "c", bad: false, fix: "" }] }).sents, [{ s: "a" }, { s: "b", bad: true, fix: "B" }, { s: "c" }], "hunt");
  same(play({ t: "recall", q: "?", recall: [{ name: "Heer", keys: ["Heer", "Armee", "ar"] }], seconds: 0 }).items, [{ name: "Heer", keys: ["heer", "armee"] }], "recall: keys in lower case, too short ones dropped");
  ok(play({ t: "recall", q: "?", recall: [{ name: "Heer", keys: ["heer"] }], seconds: 0 }).seconds >= 20, "recall: a clock even when none was given");
  same(play({ t: "write", q: "?", rubric: ["a", "b"], model: "**M**" }).model, "<b>M</b>", "write: model answer with bold");
  same(play({ t: "card", title: "T", body: "Zeile 1\nZeile 2" }).body, "Zeile 1<br>Zeile 2", "card: its lines");
  same(m({ t: "mc", q: "?", opts: ["a", "b"], a: 0, book: 2, page: 7 }).src, { material: 2, page: 7 }, "the page marker the model named");
  const html = C.spickHtml([{ title: "A <x>", lines: ["**fett** <script>"], table: [["H1", "H2"], ["a", "b"]] }, { title: "", lines: [], table: [] }]);
  same(html, "<section><h3>A &lt;x&gt;</h3><p><b>fett</b> &lt;script&gt;</p><table><tr><th>H1</th><th>H2</th></tr><tr><td>a</td><td>b</td></tr></table></section>", "the cheat sheet from sections, escaped");
});

// ---- grades and time
test(() => {
  same([C.gradeOf(1, "ch"), C.gradeOf(0.5, "ch"), C.gradeOf(0, "ch")], [6, 3.5, 1], "Swiss grades");
  same([C.gradeOf(1, "de"), C.gradeOf(0.5, "de")], [1, 3.5], "German grades (1 is best)");
  same(C.gradeOf(0.876, "pct"), 88, "percent");
  const b = C.budgetOf(120, [0.4, 0.3, 0.3]);
  ok(b.rounds.reduce((a, x) => a + x, 0) + b.mock <= 120, "rounds and mock exam fit into the person's time");
  ok(b.rounds[0] > b.rounds[1], "a bigger topic gets more time");
  ok(C.budgetOf(6000, [1]).total <= 240, "never more than four hours, however much time there is");
  if (GOLDEN) {
  const l = C.cleanLearn({ steps: { "r1:0": { best: 2, n: 1 }, "r9:0": { best: 1 }, "__proto__:1": {} }, wrong: ["r1:0", "x"], seen: { "r1:1": 1 }, secs: -5, mock: { points: 50, max: 46, grade: 6 } }, C.clean(gp()));
  same([Object.keys(l.steps), l.steps["r1:0"].best, l.wrong, l.secs, l.mock.points], [["r1:0"], 1, ["r1:0"], 0, 46], "progress: only steps that exist, shares and counts in range");
  }
});

// ---- writeCourse with a stand-in model
test(async () => {
  const files = require("../src/files");
  files.init(scratch);
  const ai = require("../src/ai");
  const engine = require("../src/engine");
  const t1 = files.addText("Der Absolutismus. Der König hat alle Macht. Das Gottesgnadentum.\f Seite zwei: Merkantilismus und Zölle.", "AB Absolutismus");
  const t2 = files.addText("Die Aufklärung. Kant: Habe Mut, dich deines eigenen Verstandes zu bedienen. Größe und Straße.", "12 Aspekte");
  const exam = {
    id: "e1",
    name: "GP",
    date: "2026-12-08",
    time: { mode: "total", minutes: 120 },
    scale: "ch",
    target: 5,
    pace: "efficient",
    materials: [
      { ...t1, id: "m1", kind: "notes" },
      { ...t2, id: "m2", kind: "notes" },
    ],
    strategy: {
      objectives: ["Die Grundpfeiler erklären", "Kant erklären"],
      topics: [
        { id: "t1", title: "Absolutismus", share: 0.6, objectives: [0], order: 0, steps: [] },
        { id: "t2", title: "Aufklärung", share: 0.4, objectives: [1], order: 1, steps: [] },
      ],
      shown: [],
    },
  };
  const E = { lz: -1, q: "", title: "", body: "", opts: [], a: 0, answers: [], items: [], pairs: [], order: [], text: "", words: [], extra: [], sents: [], seconds: 0, recall: [], rubric: [], model: "", why: "", points: 0, book: 0, page: 0 };
  const asked = [];
  const realAsk = ai.ask;
  ai.ask = async (req) => {
    asked.push(req);
    if (req.name === "course") {
      if (req.prompt.includes("round 2")) ok(req.prompt.includes("Earlier rounds already have these steps") && req.prompt.includes("Wer hat die Macht?"), "a round is told what the earlier rounds ask");
      if (req.prompt.includes('"Aufklärung"') && req.prompt.includes("round 2")) throw Object.assign(new Error("overloaded"), { code: "overloaded" });
      return {
        title: "Der Sonnenkönig",
        sub: "Grösse",
        steps: [
          { ...E, t: "mc", lz: 0, q: "Wer hat die Macht? (Straße)", opts: ["König", "Volk"], a: 0, why: "**König**", book: 1, page: 1 },
          { ...E, t: "pairs", lz: 0, q: "Paare", pairs: [{ left: "A", right: "1" }, { left: "B", right: "2" }], book: 1, page: 40 },
          { ...E, t: "gap", q: "Lücke", text: "{0} und {1}", words: ["x"] },
        ],
      };
    }
    if (req.name === "courseFinish") {
      ok(req.material.includes("<course>") && req.material.includes("Wer hat die Macht"), "the mock exam is written from the rounds");
      return { mock: { title: "Probe", sub: "", note: "", steps: [{ ...E, t: "mc", q: "1?", opts: ["a", "b"], a: 0, points: 3 }, { ...E, t: "write", q: "2?", rubric: ["x"], model: "m", points: 4 }] }, spick: [{ title: "Spick", lines: ["**A**"], table: [] }] };
    }
    throw new Error("unexpected " + req.name);
  };
  try {
    const seen = [];
    const course = await engine.writeCourse(exam, { minutesTotal: 120, today: "2026-12-07", onRound: (d, n) => seen.push(`${d}/${n}`) });
    same(seen, ["0/3", "1/3", "2/3"], "says where it is: two rounds, then the mock exam");
    same(course.rounds.map((r) => r.title), ["Der Sonnenkönig"], "a round that fails is left out, the others stay");
    same(course.rounds[0].steps.map((s) => s.t), ["mc", "pairs"], "a broken step is dropped");
    same(course.rounds[0].steps[0].src, { material: "m1", page: 1 }, "a page the model was shown is kept as material and page");
    ok(!course.rounds[0].steps[1].src, "a page the model was never shown is dropped");
    same(course.rounds[0].steps[0].lz, "o1", "objective 0 is o1");
    ok(course.rounds[0].steps[0].q.includes("Strasse") && course.rounds[0].sub === "Grösse", "Swiss spelling: ss, never ß");
    same([course.mock.steps.length, course.mock.steps[0].points, course.mock.minutes], [2, 3, 24], "the mock exam with its points and its share of the time");
    ok(course.spick.startsWith("<section><h3>Spick</h3>"), "the cheat sheet");
    ok(course.rounds[0].minutes <= 120 && course.exam.budget === 120, "within the person's time");
    ok(asked[0].material.includes("[[book 1, page 1]]") && asked[0].material.includes("AB Absolutismus"), "a round is written from the material");
    ok(/Swiss spelling/.test(asked[0].prompt) && /Guess first, then know/.test(asked[0].prompt) && /teacher's own tasks first/i.test(asked[0].prompt), "the prompt carries the reference trainer's way of teaching");
    // a shared exam without its material: the topic's summary is the material
    const shared = { ...exam, materials: [], strategy: { ...exam.strategy, topics: [{ ...exam.strategy.topics[0], summary: { core: ["Der König hat alle Macht."], bites: [], example: null } }] } };
    asked.length = 0;
    await engine.writeCourse(shared, { minutesTotal: 60 });
    ok(asked[0].material.includes("Der König hat alle Macht."), "without the pages, from the topic's summary");
    // nothing usable at all
    ai.ask = async () => ({ title: "", sub: "", steps: [{ ...E, t: "mc", q: "", opts: [], a: 0 }] });
    let err = null;
    await engine.writeCourse(exam, { minutesTotal: 60 }).catch((e) => (err = e));
    same(err && err.code, "noCourse", "no usable round: an error the window can say");
  } finally {
    ai.ask = realAsk;
  }
});

// ---- an Aced file carries the course, never the progress
test(() => {
  if (!GOLDEN) return;
  const share = require("../src/share");
  const course = C.clean(gp());
  course.rounds[0].steps[0].src = { material: "m1", page: 2 };
  course.rounds[0].steps[1].src = { material: "m2", page: 1 };
  const exam = {
    name: "GP",
    date: "2026-12-08",
    time: { mode: "total", minutes: 120 },
    scale: "ch",
    target: 5,
    pace: "efficient",
    materials: [
      { id: "m1", kind: "notes", type: "text", title: "AB", pages: 3, hash: "a".repeat(64) },
      { id: "m2", kind: "notes", type: "text", title: "Privat", pages: 3, hash: "b".repeat(64) },
    ],
    strategy: null,
    course,
    learn: { steps: { "r1:0": { best: 1 } }, secs: 999 },
  };
  const bytes = share.pack(exam, { chosen: ["m1"], appVersion: "0.8.0", shareId: "share-test-1", textOf: () => ({ pages: ["Seite 1", "Seite 2", "Seite 3"] }), pdfOf: () => null });
  const file = path.join(scratch, "gp.aced");
  fs.writeFileSync(file, bytes);
  ok(!bytes.toString("latin1").includes('"secs"'), "the progress stays home");
  const got = share.unpack(file, fs.mkdtempSync(path.join(scratch, "unpack-")));
  ok(got.course && got.course.rounds.length === 8 && got.course.mock.steps.length === 11, "the course comes along whole");
  same(got.course.rounds[0].steps[0].src, { material: "m1", page: 2 }, "a page in material that came along stays");
  ok(!got.course.rounds[0].steps[1].src, "a page in material that stayed home is dropped");
  same(canon(got.course.rounds[4].steps), canon(course.rounds[4].steps), "the steps arrive as they were sent");
});

// ---- the data file: a 0.7 file is copied once before 0.8 writes format 8
test(() => {
  const store = require("../src/store");
  const dir = fs.mkdtempSync(path.join(scratch, "data-"));
  const old = JSON.stringify({ format: 7, settings: { lang: "de" }, exams: [{ id: "e1", name: "Alt", date: "2026-12-08", time: { mode: "total", minutes: 120 }, scale: "ch", target: 5, pace: "efficient", sets: {}, materials: [], done: {}, strategy: { topics: [], objectives: [] } }] });
  fs.writeFileSync(path.join(dir, "aced.json"), old);
  store.init({ dir, systemLang: "de" });
  store.change("e1", (e) => (e.course = C.clean(GOLDEN ? gp() : { rounds: [{ id: "r1", steps: Array.from({ length: 3 }, () => ({ t: "mc", q: "?", opts: ["a", "b"], a: 0 })) }] })));
  store.init({ dir, systemLang: "de" });
  const kept = fs.readdirSync(dir).filter((f) => /^aced\.before-8\..+\.json$/.test(f));
  same(kept.length, 1, "one copy of the 0.7 file, not one per start");
  same(fs.readFileSync(path.join(dir, kept[0]), "utf8"), old, "the copy is the file as 0.7 left it");
  const saved = JSON.parse(fs.readFileSync(path.join(dir, "aced.json"), "utf8"));
  same([saved.format, saved.exams[0].course.rounds.length], [8, GOLDEN ? 8 : 1], "written as format 8, with the course");
  const view = store.view(store.exam("e1"));
  ok(view.course && view.courseUndo === null && !("coursePrevious" in view), "the window gets the course, not the one before");
});

app.whenReady().then(async () => {
  for (const fn of tests) {
    try {
      await fn();
    } catch (err) {
      failed++;
      console.log("FAIL (threw)", err.stack);
    }
  }
  fs.rmSync(scratch, { recursive: true, force: true });
  console.log(`test-08: ${passed} passed, ${failed} failed`);
  app.exit(failed ? 1 : 0);
});
