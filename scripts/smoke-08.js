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
// - 0.8.1: every round opens with its explanation («Kurz erklärt»), Enter goes on to the first
//   question, a step opens it again and leads back; narrow (the book beside it) its wide table
//   stacks. A course from 0.8.0 (no explanations) plays as before and offers to add them: one
//   request per round (the Claude stand-in), the progress stays.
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
    let sampleHash = null;
    require("../src/store").change("sample-math", (e) => {
      sampleHash = e.materials.find((m) => m.id === "m1").hash;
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

    // ---- 0.8.1: a course with explanations: Start leads to the first one, nothing to add
    ok(!(await has(".lp-introoffer")), "a course with explanations offers none to add");
    ok(await js(`document.querySelector('.lp-hero [data-next]').dataset.go === 'r1:intro'`), "Start leads to the first round's explanation");
    ok(await js(`document.querySelector('.lp-rounds li button').dataset.go === 'r1:intro'`), "so does the first round in the list");

    // ---- keys: Enter starts (with the explanation), Enter again to the first question, 1–9 answer, Esc goes back
    await key("Enter");
    await until(`window.__learn.current().view === 'intro' && window.__learn.current().rid === 'r1'`);
    ok(await js(`/^Runde 1 · .+ · Kurz erklärt · ca\\. [1-3] min lesen$/.test(document.querySelector('.lp-intro .lp-label').textContent) && document.querySelector('.lp-intro .lp-tag').textContent === 'Erst verstehen'`), "the explanation comes first: «Kurz erklärt», its reading time");
    ok(await js(`document.querySelectorAll('.lp-introbody .ib').length >= 3 && !!document.querySelector('.lp-introbody .ib.merke h3') && document.querySelector('.lp-intro h2').textContent.length > 3`), "its title, its blocks and the yellow box");
    ok(await js(`/^Danach kommen \\d+ Fragen dazu/.test(document.querySelector('.lp-intro > .lp-small').textContent) && document.querySelector('[data-act]').textContent === 'Verstanden – los geht’s'`), "how many questions follow; «Verstanden – los geht’s»");
    ok(!(await has(".lp-stepbar .lp-ex")), "on the explanation itself no button to open it");
    ok((await overflow()).length === 0, "explanation: nothing outside the window: " + (await overflow()));
    await key("Enter");
    await until(`window.__learn.current().rid === 'r1' && window.__learn.current().i === 0 && !!window.__learn.current().s`);
    ok(true, "Enter goes on to the first question");
    ok(await js(`document.querySelector('.lp-stepbar .lp-ex').textContent.trim() === 'Erklärung'`), "a step offers its round's explanation again");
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
    // the explanation again, from the step; its button leads back to that step
    await click(".lp-stepbar .lp-ex");
    await until(`window.__learn.current().view === 'intro' && window.__learn.current().back`);
    ok(await js(`document.querySelector('[data-act]').textContent === 'Zurück zu den Fragen'`), "opened from a step: «Zurück zu den Fragen»");
    await key("Enter");
    await until(`window.__learn.current().rid === 'r1' && window.__learn.current().i === 0 && !!window.__learn.current().s`);
    ok(true, "Enter leads back to the step it came from");
    await key("Escape");
    await until(`!!document.querySelector('.lp-hero')`);
    ok(true, "Esc goes back to the overview");
    ok(await js(`document.querySelector('.lp-hero [data-next]').dataset.go === 'r1:1'`), "read once, Continue goes to the next question, not to the explanation");
    await js(`window.__learn.intro('r1')`);
    await until(`window.__learn.current().view === 'intro'`);
    await key("Escape");
    await until(`!!document.querySelector('.lp-hero')`);
    ok(true, "Esc on the explanation goes back to the overview too");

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
    const read = saved ? Object.keys(saved.seen).filter((k) => k.endsWith(":intro")).sort() : [];
    ok(read.join() === course.rounds.map((r) => r.id + ":intro").sort().join(), "every round's «Weiter» led to its explanation, each saved as read: " + read.join(" "));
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
      // 0.8.1: every round's explanation
      for (const r of course.rounds) {
        await js(`window.__learn.intro(${JSON.stringify(r.id)})`);
        await sleep(60);
        const o = await overflow();
        ok(o.length === 0, `${theme} ${w}×${h}, explanation ${r.id}: nothing outside the window ${o.join(" ")}`);
      }
      if (await js(`!!document.querySelector('.lp-introbody table.stack')`) === false) await js(`window.__learn.intro(${JSON.stringify(course.rounds.find((r) => /class="stack"/.test(r.intro.body)).id)})`);
      await sleep(60);
      ok((await js(`getComputedStyle(document.querySelector('.lp-introbody table.stack td')).display`)) === "table-cell", `${theme} ${w}×${h}: a wide table stays a table`);
      if (theme === "dark") ok((await js(`getComputedStyle(document.querySelector('.lp-introbody .ib.merke h3') || document.body).color`)) === "rgb(242, 200, 75)", "dark: the yellow box's heading in yellow");
      await js(`window.__learn.step('r2', 1)`);
      await sleep(60);
      ok(await has(".lp-stepbar .lp-ex"), `${theme} ${w}×${h}: the button to the explanation in the step bar`);
      const dark = await js(`getComputedStyle(document.body).getPropertyValue('--lp-paper').trim()`);
      ok(theme === "dark" ? dark === "#1d1c1a" : dark === "#f4f1ea", `${theme}: the paper colour`);
    }
    nativeTheme.themeSource = "system";

    // ---- 0.8.1: narrow, with the book beside it: a wide table in an explanation stacks
    nativeTheme.themeSource = "light";
    win.setContentSize(820, 700);
    await sleep(250);
    await js(`window.__learn.step('r1', 0)`);
    await sleep(80);
    await js(`(() => { const s = window.__learn.current().s; [...document.querySelectorAll('.lp-opt')].find((b) => +b.dataset.j === s.a).click(); })()`);
    await until(`!!document.querySelector('.lp-booklink')`);
    await click(".lp-booklink");
    await until(`!!document.querySelector('.lp-wrap.with-book')`, 30000);
    const stacked = course.rounds.find((r) => /class="stack"/.test(r.intro.body));
    await js(`window.__learn.intro(${JSON.stringify(stacked.id)})`);
    await sleep(150);
    ok((await js(`document.querySelector('.lp').getBoundingClientRect().width`)) < 520, "the book beside it: the learning path is narrow");
    ok((await js(`getComputedStyle(document.querySelector('.lp-introbody table.stack td')).display`)) === "block" && (await js(`getComputedStyle(document.querySelector('.lp-introbody table.stack tr')).display`)) === "none", "narrow: the wide table stacks its rows, its heading row hidden");
    let o = await overflow();
    ok(o.length === 0, "narrow with the book: the explanation stays inside " + o.join(" "));
    await js(`window.__learn.step('r1', 1)`);
    await sleep(80);
    o = await overflow();
    ok(o.length === 0, "narrow with the book: the step bar with its button stays inside " + o.join(" "));
    await click(".lp-closebook");
    await sleep(150);

    // ---- 0.8.1: a course from 0.8.0 (no explanations): plays as before, offers to add them
    win.setContentSize(1280, 860);
    const plainCourse = JSON.parse(JSON.stringify(course));
    plainCourse.id = "course-from-080-test";
    plainCourse.rounds.forEach((r) => delete r.intro);
    require("../src/store").change("sample-math", (e) => {
      e.course = plainCourse;
      e.learn = null;
      // the sample's own book again (the PDF made above has no text yet: reading it would be a long OCR, beside the point here)
      e.materials.find((m) => m.id === "m1").hash = sampleHash;
    });
    win.webContents.reload();
    await until(`!!window.__nav`);
    await js(`window.aced.setSettings({ ai: { provider: "claudeCode" } })`);
    await js(`window.__nav({ name: 'exam', id: 'sample-math' })`);
    await until(`!!document.querySelector('.lp-hero')`);
    ok(await has(".lp-introoffer [data-intros]"), "a course without explanations offers to add them");
    ok(await js(`/eine KI-Anfrage pro Runde \\(8\\)/.test(document.querySelector('.lp-introoffer').textContent)`), "with what it costs: one request per round (8)");
    ok((await overflow()).length === 0, "home with the offer: nothing outside the window");
    ok(await js(`document.querySelector('.lp-hero [data-next]').dataset.go === 'r1:0'`), "without explanations Start goes straight to the first question");
    await key("Enter");
    await until(`window.__learn.current().rid === 'r1' && window.__learn.current().i === 0`);
    ok(!(await has(".lp-stepbar .lp-ex")), "and a step has no button to an explanation");
    await js(`(() => { const s = window.__learn.current().s; [...document.querySelectorAll('.lp-opt')].find((b) => +b.dataset.j === s.a).click(); })()`);
    await until(`!document.querySelector('.lp-fb').hidden`);
    await key("Escape");
    await until(`!!document.querySelector('.lp-hero')`);
    await sleep(900);
    await click(".lp-introoffer [data-intros]");
    await until(`window.aced.state().then((s) => { const e = s.exams.find((x) => x.id === 'sample-math'); return e.course.rounds.every((r) => r.intro) && !s.runs['sample-math']; })`, 60000);
    await until(`!!document.querySelector('.lp-hero') && !document.querySelector('.lp-introoffer')`);
    ok(true, "«Erklärungen ergänzen»: every round gets one (the Claude stand-in), the offer is gone");
    const withIntros = await js(`window.aced.state().then((s) => s.exams.find((x) => x.id === 'sample-math'))`);
    ok(withIntros.course.id === "course-from-080-test" && withIntros.course.rounds.every((r, i) => JSON.stringify(r.steps) === JSON.stringify(plainCourse.rounds[i].steps) && r.minutes === plainCourse.rounds[i].minutes), "the same course: steps and minutes unchanged");
    ok(withIntros.learn && withIntros.learn.steps["r1:0"] && withIntros.learn.steps["r1:0"].best === 1, "the progress stays");
    ok(await js(`document.querySelector('.lp-hero [data-next]').dataset.go === 'r1:intro'`), "Continue now leads to the first round's explanation");
    await key("Enter");
    await until(`window.__learn.current().view === 'intro'`);
    ok(await js(`document.querySelector('.lp-intro h2').textContent === 'Kurz erklärt (Stand-in)' && !!document.querySelector('.lp-introbody .ib.merke') && !!document.querySelector('.lp-introbody table.stack')`), "the new explanation shows, as blocks with the yellow box and a table");
    ok(await js(`document.querySelector('[data-act]').textContent === 'Verstanden – los geht’s'`), "not read yet: «Verstanden – los geht’s», also in a round already begun");
    await key("Enter");
    await until(`window.__learn.current().rid === 'r1' && window.__learn.current().i === 1`);
    ok(true, "and on at the first open question");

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
