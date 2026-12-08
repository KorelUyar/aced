// A real run of the learning path, the way a person makes one: a new exam, the files added
// through «Add material», «Make the plan» with the AI chosen in the settings (Claude Code by
// default), which now ends with the learning path. Then the course is walked through in the
// window and photographed at 2x, light and dark. Everything happens in a scratch profile; the
// person's own Aced data is never touched. Costs real AI calls (about one per topic, two more).
//
//   node_modules/.bin/electron scripts/try-course.js --out <dir> --name "GP" --date 2026-12-08 \
//     --minutes 120 [--scale ch] [--lang de] [--objectives <file>] <files...>
//   node_modules/.bin/electron scripts/try-course.js --out <dir> --from <dir>/course.json   (pictures only, no AI)
const { app, dialog, nativeTheme } = require("electron");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { SCALE, quiet, hideWindowsOf, capture, sleep } = require("./hidden");
const WALK = require("./fixtures/walk-08");

const argv = process.argv.slice(2).filter((a) => !a.endsWith("try-course.js"));
const opt = (name, d = null) => {
  const i = argv.indexOf("--" + name);
  if (i < 0) return d;
  const v = argv[i + 1];
  argv.splice(i, 2);
  return v;
};
const out = path.resolve(opt("out", "course-run"));
const from = opt("from");
const name = opt("name", "Exam");
const date = opt("date", new Date(Date.now() + 864e5).toISOString().slice(0, 10));
const minutes = Number(opt("minutes", "120"));
const scale = opt("scale", "ch");
const lang = opt("lang", "de");
const objectives = opt("objectives");
const files = argv.map((f) => path.resolve(f));
fs.mkdirSync(out, { recursive: true });

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "aced-try-course-"));
app.setPath("userData", scratch);
quiet();
process.env.ACED_LANG = lang;
const mainFile = path.join(__dirname, "..", "main.js");
const window = hideWindowsOf(mainFile);
require(mainFile);

app.whenReady().then(async () => {
  const win = await window;
  const errors = [];
  win.webContents.on("console-message", (e) => (e.level === "error" || e.level === 3) && errors.push(e.message));
  const js = (code) => win.webContents.executeJavaScript(code);
  const until = async (code, timeout = 20000) => {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      if (await js(code).catch(() => false)) return;
      await sleep(150);
    }
    throw new Error("timeout: " + code);
  };
  const store = require("../src/store");
  const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
  try {
    await until(`!!window.__nav && document.fonts.status === 'loaded'`);
    await js(`window.aced.setSettings({ lang: ${JSON.stringify(lang)}, ai: { provider: "claudeCode" } })`);
    let id;
    if (from) {
      // pictures only: the course from an earlier run, on a new exam
      const saved = JSON.parse(fs.readFileSync(from, "utf8"));
      id = (await js(`window.aced.createExam(${JSON.stringify({ name, date, time: { mode: "total", minutes }, scale, target: 5, pace: "efficient" })})`)).id;
      store.change(id, (e) => {
        e.course = saved.course || saved;
        e.strategy = saved.strategy || { objectives: [], topics: [], approach: "" };
      });
    } else {
      const status = await js(`window.aced.state().then((s) => s.ai)`);
      log("AI:", status.provider, status.model, status.ready ? "ready" : "NOT READY");
      if (!status.ready) throw new Error("the AI is not ready");
      id = (await js(`window.aced.createExam(${JSON.stringify({ name, date, time: { mode: "total", minutes }, scale, target: 5, pace: "efficient" })})`)).id;
      // «Add material»: the files as the Finder would hand them over
      const all = [...files, ...(objectives ? [path.resolve(objectives)] : [])];
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: all });
      const added = await js(`window.aced.chooseMaterial(${JSON.stringify(id)})`);
      log("material:", added.exam.materials.map((m) => `${m.title} (${m.kind}, ${m.pages} p.)`).join("; "), added.problems.length ? "problems: " + JSON.stringify(added.problems) : "");
      if (objectives) {
        const m = added.exam.materials.find((x) => x.title === path.basename(objectives).replace(/\.[^.]+$/, "") || x.title === path.basename(objectives));
        if (m && m.kind !== "objectives") await js(`window.aced.setMaterialKind(${JSON.stringify(id)}, ${JSON.stringify(m.id)}, "objectives")`);
      }
      for (const m of store.exam(id).materials) if (m.kind === "book" && m.pages < 30) await js(`window.aced.setMaterialKind(${JSON.stringify(id)}, ${JSON.stringify(m.id)}, "notes")`);
      log("kinds:", store.exam(id).materials.map((m) => `${m.title}=${m.kind}`).join(", "));
      // «Make the plan»: strategy, summaries, the learning path, the formula sheet
      const started = Date.now();
      const ticker = setInterval(async () => {
        const runs = await js(`window.aced.state().then((s) => s.runs)`).catch(() => ({}));
        const r = runs && runs[id];
        if (r) log("…", r.stage, r.done != null ? `${(r.done || 0) + 1}/${r.total}` : "");
      }, 30000);
      try {
        await js(`window.aced.analyze(${JSON.stringify(id)})`);
      } finally {
        clearInterval(ticker);
      }
      const e = store.exam(id);
      log(`done in ${Math.round((Date.now() - started) / 60000)} min; usage`, JSON.stringify(e.usage));
      if (!e.course) throw new Error("no course was made");
      fs.writeFileSync(path.join(out, "course.json"), JSON.stringify({ course: e.course, strategy: e.strategy }, null, 1));
      log("saved", path.join(out, "course.json"));
    }

    // ---- what it made
    const c = store.exam(id).course;
    const types = {};
    for (const r of c.rounds) for (const s of r.steps) types[s.t] = (types[s.t] || 0) + 1;
    log("rounds:", c.rounds.map((r) => `${r.title} (${r.steps.length}, ${r.minutes} min)`).join(" | "));
    log("types:", JSON.stringify(types), "mock:", c.mock ? `${c.mock.steps.length} tasks, ${c.mock.steps.reduce((a, s) => a + (s.points || 1), 0)} P, ${c.mock.minutes} min` : "none", "spick:", c.spick.length, "chars");

    // ---- pictures, 2x: light and dark
    win.setContentSize(1280 * SCALE, 860 * SCALE);
    win.webContents.setZoomFactor(SCALE);
    const shot = async (file) => {
      await sleep(450);
      fs.writeFileSync(path.join(out, file), await capture(win));
      log("shot", file);
    };
    const firstOf = (t) => {
      for (const r of c.rounds) {
        const i = r.steps.findIndex((s) => s.t === t);
        if (i >= 0) return [r.id, i];
      }
      return null;
    };
    for (const theme of ["light", "dark"]) {
      nativeTheme.themeSource = theme;
      await js(`window.aced.setSettings({ appearance: ${JSON.stringify(theme)} }).then(() => window.dispatchEvent(new Event('focus')))`);
      store.change(id, (e) => (e.learn = null));
      await js(`window.__nav({ name: 'exam', id: ${JSON.stringify(id)} })`);
      await sleep(300);
      await js(`window.__nav({ name: 'exam', id: ${JSON.stringify(id)} })`);
      await until(`!!document.querySelector('.lp-hero')`);
      await shot(`home-${theme}.png`);
      // 0.8.1: the first round's explanation, read before its questions
      if (c.rounds[0].intro) {
        await js(`window.__learn.intro(${JSON.stringify(c.rounds[0].id)})`);
        await shot(`intro-${theme}.png`);
        await js(`document.querySelector('.lp-main').scrollTo(0, 1e6)`);
        await shot(`intro-end-${theme}.png`);
      }
      for (const t of ["mc", "pairs", "hunt", "recall", "match", "gap", "order", "write", "card", "multi"]) {
        const at = firstOf(t);
        if (!at) continue;
        await js(`window.__learn.step(${JSON.stringify(at[0])}, ${at[1]})`);
        await sleep(200);
        await shot(`step-${t}-${theme}.png`);
      }
      if (theme === "light") {
        // feedback pictures: answer one step and take it before «Next»
        for (const t of ["mc", "hunt", "pairs", "write"]) {
          const at = firstOf(t);
          if (!at) continue;
          await js(`window.__learn.step(${JSON.stringify(at[0])}, ${at[1]})`);
          await sleep(150);
          await js(`(async () => { const s = window.__learn.current().s; const q = (x) => document.querySelector(x); const qa = (x) => [...document.querySelectorAll(x)];
            if (s.t === 'mc') qa('.lp-opt').find((b) => +b.dataset.j !== s.a).click();
            if (s.t === 'hunt') { s.sents.forEach((x, j) => x.bad && j !== s.sents.findIndex((y) => y.bad) && qa('.lp-sent').find((e) => +e.dataset.j === j).click()); q('[data-act]').click(); }
            if (s.t === 'pairs') { for (let j = 0; j < s.pairs.length; j++) { qa('.lp-col.l .lp-pc').find((b) => +b.dataset.j === j).click(); qa('.lp-col.r .lp-pc').find((b) => +b.dataset.j === j).click(); } }
            if (s.t === 'write') { q('.lp-wtxt').value = 'Kant: Ausgang aus der Unmündigkeit …'; q('[data-act]').click(); await new Promise((r) => setTimeout(r, 300)); q('.lp-rb').click(); }
          })()`);
          await sleep(600);
          await js(`(() => { const f = document.querySelector('.lp-fb:not([hidden])') || document.querySelector('.lp-wsol'); if (f) f.scrollIntoView({ block: 'center' }); })()`);
          await shot(`feedback-${t}-${theme}.png`);
        }
        // the mock exam, answered, and its grade
        store.change(id, (e) => (e.learn = null));
        await js(`window.__nav({ name: 'exam', id: ${JSON.stringify(id)}, n: 2 })`);
        await sleep(300);
        if (c.mock) {
          await js(`window.__learn.step('mock', 0)`);
          await js(`(${WALK})(["mock:1", "mock:3"])`);
          await until(`!!document.querySelector('.lp-end')`);
          await shot(`mock-result-${theme}.png`);
        }
      }
      await js(`window.__learn.go({ name: 'spick' })`);
      await sleep(200);
      await shot(`spick-${theme}.png`);
    }
    nativeTheme.themeSource = "system";
    if (errors.length) log("errors in the window:", errors.join(" | "));
  } catch (err) {
    console.log("FAIL", err.stack || err);
    process.exitCode = 1;
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
    app.exit();
  }
});
