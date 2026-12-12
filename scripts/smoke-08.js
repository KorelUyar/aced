// The learning path of 0.8 in the window, hidden, on the sample exam with the golden course
// (scripts/fixtures/course-gp.js):
//
//   node_modules/.bin/electron scripts/smoke-08.js
//
// - The exam opens to its learning path; the plan and the cards stay one click away.
// - Every step of every round and of the mock exam is answered (some wrong on purpose): the right
//   feedback, the mistakes go to the review, the review empties it, the mock exam has a grade.
// - The progress is saved through the main process and is there after the window reloads.
// - A step's page opens the book beside it; the cheat sheet; the keys 1–9, Enter, Esc.
// - Light and dark, a small and a large window: nothing runs out of the window, no errors.
const { app, nativeTheme } = require("electron");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { quiet, hideWindowsOf, sleep } = require("./hidden");
const WALK = require("./fixtures/walk-08");

process.env.ACED_SAMPLE = "1";
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "aced-smoke-08-"));
app.setPath("userData", scratch);
fs.writeFileSync(path.join(scratch, "claude-state"), "ok");
Object.assign(process.env, { ACED_CLAUDE: path.join(__dirname, "fixtures", "claude-stub.sh"), ACED_STUB_STATE: path.join(scratch, "claude-state") });
quiet();
const mainFile = path.join(__dirname, "..", "main.js");
const window = hideWindowsOf(mainFile);
require(mainFile);

let passed = 0;
let failed = 0;
const ok = (value, message) => {
  if (value) passed++;
  else {
    failed++;
    console.log("FAIL", message);
  }
};

const WRONG = ["r1:2", "r2:4", "r3:3", "r4:0", "r5:5", "r6:1", "r7:5", "mock:1"];

app.whenReady().then(async () => {
  const win = await window;
  const errors = [];
  // Chromium's notice when the book redraws to a new width within one frame (book.js's
  // ResizeObserver) is not an error of the page; everything else is.
  win.webContents.on("console-message", (e) => (e.level === "error" || e.level === 3) && !/^ResizeObserver loop completed with undelivered notifications/.test(e.message) && errors.push(e.message));
  const js = (code) => win.webContents.executeJavaScript(code);
  const until = async (code, timeout = 20000) => {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      if (await js(code).catch(() => false)) return true;
      await sleep(150);
    }
    throw new Error("timeout: " + code);
  };
  const has = (sel) => js(`!!document.querySelector(${JSON.stringify(sel)})`);
  const click = (sel) => js(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return false; el.click(); return true; })()`);
  const key = (k) => js(`document.dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(k)}, bubbles: true }))`);
  // Nothing wider than the window: every element of the view inside the visible width.
  const overflow = () =>
    js(`(() => { const out = []; const root = document.querySelector('.lp-main') || document.body; const w = root.getBoundingClientRect().right + 1;
      for (const el of document.querySelectorAll('.lp *')) { const r = el.getBoundingClientRect(); if (r.width && r.right > w && !el.closest('.katex')) out.push(el.className || el.tagName); }
      // text that runs out of its own button
      for (const el of document.querySelectorAll('.lp button')) if (el.offsetParent && el.scrollWidth > el.clientWidth + 1) out.push('text out of ' + el.className + ': ' + el.textContent.slice(0, 30));
      const scrolls = root.scrollWidth > root.clientWidth + 1; return scrolls ? ['scrollWidth'].concat(out.slice(0, 3)) : out.slice(0, 3); })()`);
  try {
    // ---- the sample exam gets the golden course, and a page of the sample book on its first step
    const raw = require("./fixtures/course-gp").goldenCourse();
    if (!raw) {
      console.log("SKIP the golden course is not on this Mac (see scripts/fixtures/course-gp.js)");
      fs.rmSync(scratch, { recursive: true, force: true });
      return app.exit(0);
    }
    const { sampleBook } = require("./fixtures/sample-07");
    const made = path.join(scratch, "book.pdf");
    await sampleBook(made);
    const hash = require("crypto").createHash("sha256").update(fs.readFileSync(made)).digest("hex");
    fs.copyFileSync(made, require("../src/files").pdfPath(hash));
    const course = require("../src/course").clean(raw, { materialOf: (m, p) => ({ material: m, page: p }) });
    course.rounds[0].steps[0].src = { material: "m1", page: 2 };
    require("../src/store").change("sample-math", (e) => {
      e.materials.find((m) => m.id === "m1").hash = hash;
      e.course = course;
      e.learn = null;
    });
    await until(`!!window.__nav && document.fonts.status === 'loaded'`);
    await js(`window.aced.setSettings({ lang: "de" }).then(() => window.dispatchEvent(new Event('focus')))`);
    await sleep(400);
    win.setContentSize(1280, 860);

    // ---- the exam opens to its learning path
    await js(`window.__nav({ name: 'exam', id: 'sample-math' })`);
    await until(`!!document.querySelector('.lp-hero')`);
    ok(await js(`document.querySelector('#toLearn').getAttribute('aria-pressed') === 'true'`), "the exam opens to the learning path, its tab pressed");
    ok(await js(`document.fonts.check('16px Parkinsans')`), "Parkinsans is loaded");
    ok(await js(`document.querySelector('.lp-hero h1').textContent.includes('Absolutismus')`), "the course's title");
    ok((await js(`document.querySelectorAll('.lp-rounds li').length`)) === 9, "eight rounds and the mock exam on the home");
    ok((await js(`document.querySelectorAll('.lp-lz li').length`)) === 8, "eight learning objectives");
    ok((await overflow()).length === 0, "home: nothing outside the window: " + (await overflow()));
    await click("#toPlan");
    await until(`!!document.querySelector('.path .stage')`);
    ok(await has("#toLearn"), "the plan is one click away, and the way back");
    await click("#toLearn");
    await until(`!!document.querySelector('.lp-hero')`);

    // ---- keys: Enter starts, 1–9 answer, Esc goes back
    await key("Enter");
    await until(`window.__learn.current().rid === 'r1'`);
    const first = await js(`window.__learn.current().s`);
    const n = await js(`[...document.querySelectorAll('.lp-opt')].findIndex((b) => +b.dataset.j === ${first.a})`);
    await key(String(n + 1));
    await until(`!document.querySelector('.lp-fb').hidden`);
    ok(await js(`document.querySelector('.lp-fb').classList.contains('good')`), "a number key answers, the right one is right");
    ok(await has(".lp-booklink"), "a step with a page offers the book");
    await click(".lp-booklink");
    await until(`!!document.querySelector('.lp-side .book, .lp-side canvas, .lp-side [class*="page"]')`, 30000);
    ok(await has(".lp-wrap.with-book"), "the book opens beside the learning path");
    await click(".lp-closebook");
    await sleep(200);
    ok(!(await has(".lp-side")), "and closes again");
    await key("Escape");
    await until(`!!document.querySelector('.lp-hero')`);
    ok(true, "Esc goes back to the overview");

    // ---- every step, some wrong on purpose
    await click(".lp-hero [data-go]");
    await until(`window.__learn.current().rid === 'r1'`);
    const log = await js(`(${WALK})(${JSON.stringify(WRONG)})`);
    const steps = course.rounds.reduce((a, r) => a + r.steps.filter((s) => s.t !== "card").length, 0) + course.mock.steps.length - 1; // the first step was answered above
    ok(log.length === steps, `every scored step answered (${log.length} of ${steps})`);
    const wrongFeedback = log.filter(([k, , cls]) => (WRONG.includes(k) ? !/bad|mid/.test(cls) : !/good/.test(cls)));
    ok(!wrongFeedback.length, "right answers are right, the wrong ones are not: " + JSON.stringify(wrongFeedback.slice(0, 4)));
    ok(new Set(log.map((x) => x[1])).size === 9, "all nine kinds of question were played (and the cards)");
    await until(`!!document.querySelector('.lp-end')`);
    ok(await js(`/Note \\d/.test(document.querySelector('.lp-end h1').textContent)`), "the mock exam ends with a grade");
    ok((await overflow()).length === 0, "mock result: nothing outside the window");

    // ---- saved through the main process; there after a reload
    await sleep(900);
    const saved = await js(`window.aced.state().then((s) => s.exams.find((e) => e.id === 'sample-math').learn)`);
    ok(saved && Object.keys(saved.steps).length === steps + 1 && saved.wrong.length === WRONG.length - 1 && saved.mock && saved.mock.max === 46, `progress saved: ${saved && Object.keys(saved.steps).length} steps, ${saved && saved.wrong.length} mistakes, mock ${saved && saved.mock && saved.mock.points}/46`);
    win.webContents.reload();
    await until(`!!window.__nav`);
    await js(`window.__nav({ name: 'exam', id: 'sample-math' })`);
    await until(`!!document.querySelector('.lp-hero')`);
    ok(await js(`/Fehler wiederholen/.test(document.querySelector('.lp-hero .lp-btn.primary').textContent)`), "after a reload: the next thing is to review the mistakes");

    // ---- the review empties the list
    await click(".lp-hero [data-review]");
    await until(`window.__learn.current().mode === 'review'`);
    await js(`(${WALK})([])`);
    await until(`!!document.querySelector('.lp-end')`);
    ok(await js(`/Alles sitzt/.test(document.querySelector('.lp-end h1').textContent)`), "the review: everything sits, the list is empty");

    // ---- the cheat sheet
    await click("[data-home]");
    await until(`!!document.querySelector('.lp-hero')`);
    await click(".lp-hero [data-spick]");
    await until(`!!document.querySelector('.lp-spick section')`);
    ok((await js(`document.querySelectorAll('.lp-spick section').length`)) === 6 && (await has(".lp-spick table")), "the cheat sheet with its sections and tables");

    // ---- "undo course" brings back the course before with its own progress (here: none); the
    // player that goes away must not save the other course's progress over it
    require("../src/store").change("sample-math", (e) => (e.coursePrevious = { course: { ...e.course, id: "previous-course", made: "2026-01-01" }, learn: null, at: Date.now() }));
    win.webContents.reload();
    await until(`!!window.__nav`);
    await js(`window.__nav({ name: 'exam', id: 'sample-math' })`);
    await until(`!!document.querySelector('.lp-foot [data-undo]')`);
    // one more answer, saved (the save timer has run) before undo
    await js(`window.__learn.step('r1', 0)`);
    await until(`window.__learn.current().rid === 'r1'`);
    const one = await js(`window.__learn.current().s`);
    const at = await js(`[...document.querySelectorAll('.lp-opt')].findIndex((b) => +b.dataset.j === ${one.a})`);
    await key(String(at + 1));
    await sleep(900);
    await click("[data-home]");
    await until(`!!document.querySelector('.lp-foot [data-undo]')`);
    ok(await click(".lp-foot [data-undo]"), "a course before this one: undo is offered");
    await sleep(1500);
    const after = require("../src/store").exam("sample-math");
    ok(after.learn === null && after.coursePrevious && after.coursePrevious.learn && after.coursePrevious.learn.mock, "undo: the progress stays with its course, the course brought back has none");

    // ---- light and dark, small and large: every kind of step, nothing outside the window
    const kinds = new Map();
    course.rounds.forEach((r) => r.steps.forEach((s, i) => !kinds.has(s.t) && kinds.set(s.t, `${r.id}:${i}`)));
    for (const [theme, w, h] of [["light", 760, 640], ["dark", 760, 640], ["dark", 1500, 950]]) {
      nativeTheme.themeSource = theme;
      win.setContentSize(w, h);
      await sleep(250);
      for (const [t, at] of kinds) {
        const [rid, i] = at.split(":");
        await js(`window.__learn.step(${JSON.stringify(rid)}, ${i})`);
        await sleep(80);
        const o = await overflow();
        ok(o.length === 0, `${theme} ${w}×${h}, ${t}: nothing outside the window ${o.join(" ")}`);
        if (t === "match") ok((await js(`getComputedStyle(document.querySelector('.lp-chips')).gridTemplateColumns.split(' ').length`)) > 1, `${theme} ${w}×${h}: the options of a row stand side by side`);
      }
      const dark = await js(`getComputedStyle(document.body).getPropertyValue('--lp-paper').trim()`);
      ok(theme === "dark" ? dark === "#1d1c1a" : dark === "#f4f1ea", `${theme}: the paper colour`);
    }
    nativeTheme.themeSource = "system";

    ok(!errors.length, "no errors in the window: " + errors.join(" | "));
  } catch (err) {
    failed++;
    console.log("FAIL", err.stack);
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
  console.log(`${failed ? "FAIL" : "ok"} the learning path of 0.8: ${passed} passed, ${failed} failed`);
  app.exit(failed ? 1 : 0);
});
