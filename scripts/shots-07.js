// Pictures of 0.7 (builder A), on the sample exam with made-up content, in a hidden window at 2x:
//
//   node_modules/.bin/electron scripts/shots-07.js <outDir> <light|dark> [en|de]
//
// A small theory step («In short», marked terms, German with English below, a quick question)
// and a book exercise with sub-questions after «Check».
const { app, nativeTheme } = require("electron");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { SCALE, quiet, hideWindowsOf, capture, sleep } = require("./hidden");

const [outArg, theme = "dark", lang = "en"] = process.argv.slice(2).filter((a) => !a.startsWith("--") && !a.endsWith("shots-07.js"));
const out = path.resolve(outArg || "learn-shots");
fs.mkdirSync(out, { recursive: true });
process.env.ACED_SAMPLE = "1";
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "aced-07-shots-"));
app.setPath("userData", scratch);
fs.writeFileSync(path.join(scratch, "claude-state"), "ok");
Object.assign(process.env, { ACED_CLAUDE: path.join(__dirname, "fixtures", "claude-stub.sh"), ACED_STUB_STATE: path.join(scratch, "claude-state") });
quiet();
const mainFile = path.join(__dirname, "..", "main.js");
const window = hideWindowsOf(mainFile);
require(mainFile);

const { sampleBook, BITES, PARTS_TASK } = require("./fixtures/sample-07");

app.whenReady().then(async () => {
  const win = await window;
  // The book beside the plan: an invented one, under its fingerprint like any book. The first
  // topic starts afresh in these pictures (the sample has ticks on it from before 0.6).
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
  win.setContentSize(1360 * SCALE, 860 * SCALE);
  const js = (code) => win.webContents.executeJavaScript(code);
  const until = async (code, timeout = 20000) => {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      if (await js(code).catch(() => false)) return;
      await sleep(150);
    }
    throw new Error("timeout: " + code);
  };
  const click = (sel) => js(`document.querySelector(${JSON.stringify(sel)}).click()`);
  const lights = `(() => { if (document.getElementById('shotChrome')) return;
    const d = document.createElement('div'); d.id = 'shotChrome';
    Object.assign(d.style, { position: 'fixed', left: '18px', top: '20px', display: 'flex', gap: '8px', zIndex: 99, pointerEvents: 'none' });
    for (const c of ['#ff5f57', '#febc2e', '#28c840']) { const s = document.createElement('span');
      Object.assign(s.style, { width: '12px', height: '12px', borderRadius: '50%', background: c, boxShadow: 'inset 0 0 0 .5px rgb(0 0 0 / .18)' }); d.append(s); }
    document.body.append(d); })()`;
  const shot = async (name) => {
    await js(lights);
    await sleep(500);
    const file = path.join(out, `step-${name}${lang === "en" ? "" : "-" + lang}-${theme}.png`);
    fs.writeFileSync(file, await capture(win));
    console.log("shot", file);
  };
  try {
    await until(`!!window.__nav && document.fonts.status === 'loaded'`);
    win.webContents.setZoomFactor(SCALE);
    nativeTheme.themeSource = theme;
    await js(`window.aced.setSettings({ appearance: ${JSON.stringify(theme)}, lang: ${JSON.stringify(lang)} }).then(() => window.dispatchEvent(new Event('focus')))`);
    await sleep(500);
    await js(`window.__nav({ name: 'exam', id: 'sample-math' })`);
    await until(`!!document.querySelector('.bites')`);
    await js(`document.querySelector('.stage.current').scrollIntoView({ block: 'start' })`);
    await js(`(() => { const f = document.querySelector('.bite-check input.ans'); f.value = 'Scheitelpunkt'; f.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await sleep(200);
    await js(`document.querySelector('.bite-check .btn').click()`);
    await until(`!!document.querySelector('.bite-check .ans-wrap.right')`);
    await shot("bite");
    // The exercise with sub-questions, after «Check».
    const typeIn = (key, v) => js(`(() => { const f = document.querySelector('[data-part="${key}"] .ans'); f.value = ${JSON.stringify(v)}; f.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    // «Practise it»: the book's exercise with sub-questions opens in the app.
    await click(".bites .task-source");
    await until(`!!document.querySelector('.drawer.tasks')`);
    for (let i = 0; i < 6 && !(await js(`!!document.querySelector('.parts-card')`)); i++) {
      await click("#nextTask");
      await sleep(250);
    }
    await until(`!!document.querySelector('.parts-card')`);
    await typeIn("a", "f(x) = 2(x + 1)^2 + 4");
    await typeIn("b1", "6");
    await typeIn("b2", "Sie ist nach oben offen, weil a positiv ist");
    await sleep(200);
    await click("#checkParts");
    await until(`!!document.querySelector('.parts-card .cmp')`);
    await shot("parts");
  } catch (err) {
    console.log("FAIL", err.message);
    process.exitCode = 1;
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
    app.exit();
  }
});
