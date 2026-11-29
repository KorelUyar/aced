// The views of 0.7 link up, in a hidden window on the sample exam with made-up content:
//
//   node_modules/.bin/electron scripts/smoke-07.js
//
// - The path: a topic starts with its small theory steps; a quick question is checked here.
// - «Practise it» opens the book's exercise with sub-questions, and «Check» marks each part.
// - The Cards tab in the top bar opens the deck of the exam, and goes back to the plan.
// - The final exam on the path opens the exam view.
const { app } = require("electron");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { quiet, hideWindowsOf, sleep } = require("./hidden");
const { sampleBook, BITES, PARTS_TASK } = require("./fixtures/sample-07");

process.env.ACED_SAMPLE = "1";
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "aced-smoke-07-"));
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

app.whenReady().then(async () => {
  const win = await window;
  const errors = [];
  win.webContents.on("console-message", (e) => (e.level === "error" || e.level === 3) && errors.push(e.message));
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
  const type = (sel, v) => js(`(() => { const f = document.querySelector(${JSON.stringify(sel)}); f.value = ${JSON.stringify(v)}; f.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  try {
    const made = path.join(scratch, "book.pdf");
    await sampleBook(made);
    const hash = require("crypto").createHash("sha256").update(fs.readFileSync(made)).digest("hex");
    fs.copyFileSync(made, require("../src/files").pdfPath(hash));
    require("../src/store").change("sample-math", (e) => {
      e.materials.find((m) => m.id === "m1").hash = hash;
      for (const id of ["t1/sum", "t1/r0", "t1/s0", "t1/s1", "t2/r0"]) delete e.done[id];
      const t1 = e.strategy.topics.find((t) => t.id === "t1");
      e.contentLang = "both";
      t1.summary.bites = BITES;
      t1.tasks.push(PARTS_TASK);
      t1.steps.find((st) => st.id === "t1/s1").labels.push("10");
    });
    await until(`!!window.__nav && document.fonts.status === 'loaded'`);
    await js(`window.aced.setSettings({ lang: "en" }).then(() => window.dispatchEvent(new Event('focus')))`);
    await sleep(300);

    // ---- path → small steps
    await js(`window.__nav({ name: 'exam', id: 'sample-math' })`);
    await until(`!!document.querySelector('.bites')`);
    ok(await has(".stage.current .bites"), "the current topic starts with its small theory steps");
    await type(".bite-check input.ans", "Vertex");
    await click(".bite-check .btn");
    await until(`!!document.querySelector('.bite-check .ans-wrap.right')`);
    ok(true, "a quick question answered in English is right");

    // ---- small step → the book's exercise with sub-questions
    await click(".bites .task-source");
    await until(`!!document.querySelector('.drawer.tasks')`);
    for (let i = 0; i < 6 && !(await has(".parts-card")); i++) {
      await click("#nextTask");
      await sleep(250);
    }
    await until(`!!document.querySelector('.parts-card')`);
    ok(await has('.parts-card [data-part="a"] .ans') && (await has('.parts-card [data-part="b2"] .ans')), "the exercise has one answer per sub-question");
    await type('[data-part="a"] .ans', "f(x) = 2(x + 1)^2 + 4");
    await type('[data-part="b1"] .ans', "6");
    await type('[data-part="b2"] .ans', "Nach oben, weil a positiv ist");
    await sleep(200);
    await click("#checkParts");
    await until(`!!document.querySelector('.parts-card .cmp')`);
    ok(await has(".parts-card .ans-wrap.right"), "«Check» marks the parts");

    // ---- the Cards tab in the top bar
    await js(`window.__nav({ name: 'exam', id: 'sample-math' })`);
    await until(`!!document.querySelector('#toCards')`);
    ok((await js(`(() => { const b = [...document.querySelectorAll('.tabs.panels button')].map((x) => x.id || x.dataset.panel || ''); return b.indexOf('toCards') === 1; })()`)), "Cards stands second in the top bar, after Book");
    await click("#toCards");
    await until(`!!document.querySelector('.cards-page')`);
    ok(await has(".cards-page"), "the Cards tab opens the deck");
    await click("#toCards");
    await until(`!!document.querySelector('.path .stage')`);
    ok(true, "and the tab goes back to the plan");

    // ---- the final exam on the path
    await click("#finalStart");
    await until(`document.querySelectorAll('.question-card').length > 0`, 60000);
    ok(await has(".question-card"), "the final exam opens from the path");

    ok(!errors.length, "no errors in the window: " + errors.join(" | "));
  } catch (err) {
    failed++;
    console.log("FAIL", err.stack);
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
  console.log(`${failed ? "FAIL" : "ok"} the views of 0.7 link up: ${passed} passed, ${failed} failed`);
  app.exit(failed ? 1 : 0);
});
