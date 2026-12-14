// 0.8.3: the «Web page» share of an exam with a learning path is the player. Hidden windows:
//
//   node_modules/.bin/electron scripts/smoke-web.js [--shots <dir>]
//
// - The page is one file that loads nothing from the net (every request but the file and blob: is
//   refused and counted).
// - It plays: every step of every round (some wrong on purpose), the explanation first where a
//   round has one, the mock exam with a grade; formulas drawn (KaTeX inside the page).
// - The progress stays in the browser: after a reload the overview shows it.
// - A phone width (390 px) and a desktop width: nothing runs out of the page, no errors.
// - It carries no progress, no file paths, no settings of the person.
const { app, BrowserWindow, session } = require("electron");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { quiet, sleep, SCALE, capture } = require("./hidden");
const WALK = require("./fixtures/walk-08");
const { playerPage } = require("../src/webplayer");
const { clean } = require("../src/course");

const argv = process.argv;
const shotsAt = argv.includes("--shots") ? path.resolve(argv[argv.indexOf("--shots") + 1]) : null;
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "aced-smoke-web-"));
app.setPath("userData", scratch);
quiet();

let passed = 0;
let failed = 0;
const ok = (v, m) => (v ? passed++ : (failed++, console.log("FAIL", m)));

/** A small course in the app's own format: two rounds (the first with an explanation), a mock exam, a formula. */
function sampleCourse() {
  const raw = {
    v: 1,
    id: "web-test",
    exam: { title: "Quadratic functions", day: "2026-12-20", budget: 45 },
    lz: [{ id: "o1", text: "Find the vertex of a parabola" }, { id: "o2", text: "Solve a quadratic equation" }],
    rounds: [
      {
        id: "r1",
        title: "The vertex",
        sub: "Vertex form and completing the square",
        minutes: 12,
        intro: { title: "Where a parabola turns", minutes: 2, body: '<div class="ib"><p>Every quadratic function can be written in <b>vertex form</b> $f(x) = a(x-d)^2 + e$, and the parabola turns at its vertex.</p></div><div class="merke"><p>The vertex is the point $S(d \\mid e)$ of the vertex form.</p></div>' },
        steps: [
          { t: "mc", q: "What is the vertex of $f(x) = (x-3)^2 - 4$?", opts: ["$(3, -4)$", "$(-3, 4)$", "$(3, 4)$", "$(-3, -4)$"], a: 0, why: "Read $d = 3$ and $e = -4$ from the vertex form." },
          { t: "card", title: "Completing the square", body: "$x^2 + px = (x + p/2)^2 - (p/2)^2$" },
          { t: "order", q: "Put the steps in order", items: ["Write the normal form", "Complete the square", "Read the vertex"], why: "From the normal form to the vertex." },
          { t: "pairs", q: "Match", pairs: [["a > 0", "opens upwards"], ["a < 0", "opens downwards"], ["a = 0", "not a parabola"]], why: "The sign of a decides." },
        ],
      },
      {
        id: "r2",
        title: "Solving",
        sub: "The quadratic formula",
        minutes: 12,
        steps: [
          { t: "multi", q: "Which are solutions of $x^2 - 7x + 12 = 0$?", opts: ["3", "4", "-3", "7"], a: [0, 1], why: "$(x-3)(x-4) = 0$" },
          { t: "gap", q: "Fill in the gaps", text: "A quadratic equation has at most {0} solutions; with a negative {1} it has none.", words: ["two", "discriminant"], why: "The discriminant decides." },
          { t: "match", q: "How many solutions?", opts: ["none", "one", "two"], items: [{ s: "$x^2 + 1 = 0$", a: 0 }, { s: "$x^2 - 6x + 9 = 0$", a: 1 }, { s: "$x^2 - 1 = 0$", a: 2 }], why: "Look at the discriminant." },
        ],
      },
    ],
    mock: { title: "Mock exam", minutes: 10, steps: [{ t: "mc", q: "Vertex of $x^2 - 4x + 1$?", opts: ["$(2, -3)$", "$(-2, 3)$", "$(2, 3)$"], a: 0, points: 2, why: "$(x-2)^2 - 3$" }, { t: "mc", q: "Solutions of $x^2 = 9$?", opts: ["$\\pm 3$", "3", "9"], a: 0, points: 1, why: "Both signs." }] },
    spick: "<h3>Vertex form</h3><p>$f(x) = a(x-d)^2 + e$</p>",
    made: "2026-12-14",
    model: "claude-opus-5-5",
  };
  return clean(raw, { materialOf: () => null });
}

app.whenReady().then(async () => {
  const errors = [];
  const outside = [];
  try {
    const course = sampleCourse();
    ok(course && course.rounds.length === 2 && course.rounds[0].intro && course.mock, "the sample course is a course (2 rounds, an explanation, a mock exam)");
    const exam = { id: "e1", name: "Maths test", date: "2026-12-20", scale: "ch", course, learn: { steps: { "r1:0": { best: 1 } }, secs: 999 }, materials: [{ id: "m1", path: "/Users/someone/private/book.pdf" }], settings: { key: "sk-secret" } };
    const html = playerPage(exam, { lang: "en" });
    const file = path.join(scratch, "Maths test.html");
    fs.writeFileSync(file, html);
    ok(!/\/Users\/someone|sk-secret|"secs":999/.test(html), "the page carries no file path, key or progress of the person");
    ok(html.length < 3_000_000, `the page is one file of a sensible size (${Math.round(html.length / 1024)} KB)`);
    let threw = false;
    try {
      playerPage({ name: "x" });
    } catch {
      threw = true;
    }
    ok(threw, "an exam without a learning path has no player page");

    const ses = session.fromPartition("web-smoke");
    ses.webRequest.onBeforeRequest((d, cb) => {
      const fine = d.url.startsWith("file:") || d.url.startsWith("blob:") || d.url.startsWith("data:") || d.url.startsWith("devtools:");
      if (!fine) outside.push(d.url);
      cb({ cancel: !fine });
    });
    const win = new BrowserWindow({ show: false, width: 1280, height: 860, paintWhenInitiallyHidden: true, enableLargerThanScreen: true, webPreferences: { session: ses, backgroundThrottling: false, sandbox: true, contextIsolation: true } });
    win.webContents.on("console-message", (e) => (e.level === "error" || e.level === 3 || e.level === "warning" || e.level === 2) && errors.push(e.message));
    const js = (c) => win.webContents.executeJavaScript(c);
    const until = async (c, t = 15000) => {
      const end = Date.now() + t;
      while (Date.now() < end) {
        if (await js(c).catch(() => false)) return true;
        await sleep(100);
      }
      throw new Error("timeout: " + c);
    };
    const shot = async (name) => {
      if (!shotsAt) return;
      fs.mkdirSync(shotsAt, { recursive: true });
      await sleep(400);
      fs.writeFileSync(path.join(shotsAt, name), await capture(win));
    };
    const overflow = () => js(`document.documentElement.scrollWidth > document.documentElement.clientWidth + 1 || [...document.querySelectorAll('.lp *')].some((el) => { const r = el.getBoundingClientRect(); return el.offsetParent && r.width && r.right > innerWidth + 1; })`);

    await win.loadFile(file);
    await until(`!!document.querySelector('.lp-hero') && document.fonts.status === 'loaded'`);
    ok(await js(`document.querySelector('.lp-hero h1').textContent === 'Quadratic functions'`), "the page opens to the learning path's overview");
    ok(await js(`/Every round starts with a short explanation/.test(document.querySelector('.lp-lead').textContent)`), "the lead says the rounds start with an explanation");
    ok(await js(`!document.querySelector('[data-rebuild]') && !document.querySelector('[data-intros]')`), "nothing on the page needs the app (no rebuild, no AI)");
    ok(await js(`/Claude Opus 5\\.5/.test(document.querySelector('.lp-foot').textContent)`), "the footer names the model in words");
    ok(!(await overflow()), "desktop width: nothing runs out of the page");
    await shot("web-overview.png");

    // Start leads to round 1's explanation, with a formula drawn
    await js(`document.querySelector('.lp-cta .lp-btn.primary').click()`);
    await until(`!!document.querySelector('.lp-intro')`);
    ok(await js(`!!document.querySelector('.lp-intro .katex')`), "the explanation comes first, its formula drawn by KaTeX");
    await shot("web-explanation.png");
    await js(`document.querySelector('[data-act]').click()`);
    await until(`window.__learn.current().rid === 'r1' && window.__learn.current().i === 0`);
    ok(true, "after the explanation: the first question");

    // the order of a step's options stays when it is opened again
    const order1 = await js(`[...document.querySelectorAll('.lp-opt')].map((b) => b.dataset.j).join()`);
    await js(`window.__learn.go({ name: 'home' })`);
    await js(`window.__learn.step('r1', 0)`);
    const order2 = await js(`[...document.querySelectorAll('.lp-opt')].map((b) => b.dataset.j).join()`);
    ok(order1 === order2, "a step keeps the order of its options when it is opened again");

    const log1 = await js(`(${WALK})(["r1:2"], null, ["r1"])`);
    ok(log1.length === 3 && log1.some((l) => l[0] === "r1:2" && /bad|half/.test(l[2])), "round 1 played, one step wrong on purpose: " + JSON.stringify(log1));
    await js(`window.__learn.step('r2', 0)`);
    const log2 = await js(`(${WALK})([], null, ["r2"])`);
    ok(log2.length === 3, "round 2 played: " + JSON.stringify(log2));
    await shot("web-feedback.png");
    await js(`window.__learn.step('mock', 0)`);
    await js(`(${WALK})(["mock:1"])`);
    await until(`!!document.querySelector('.lp-end')`);
    ok(await js(`/\\d/.test(document.querySelector('.lp-end').textContent)`), "the mock exam ends with a result");
    await sleep(1600); // the player saves after a moment

    // the progress stays in this browser
    await win.reload();
    await until(`!!document.querySelector('.lp-hero')`);
    const st = await js(`window.__learn.state()`);
    ok(Object.keys(st.steps).length >= 7 && st.mock, "after a reload the progress is still there (" + Object.keys(st.steps).length + " steps, mock)");
    ok(await js(`/Review/.test(document.querySelector('.lp-cta').textContent)`), "the wrong step waits in «Review mistakes»");

    // a phone
    win.setContentSize(390, 844);
    await sleep(300);
    await js(`window.__learn.go({ name: 'home' })`);
    ok(!(await overflow()), "phone width: the overview stays inside the page");
    await js(`window.__learn.step('r2', 2)`);
    await sleep(200);
    ok(!(await overflow()), "phone width: a step stays inside the page");
    if (shotsAt) {
      win.setContentSize(390 * SCALE, 844 * SCALE);
      win.webContents.setZoomFactor(SCALE);
      await js(`window.__learn.go({ name: 'home' })`);
      await shot("web-phone-overview.png");
      await js(`window.__learn.step('r1', 0)`);
      await shot("web-phone-step.png");
    }
    // German
    fs.writeFileSync(file, playerPage(exam, { lang: "de" }));
    await win.loadFile(file);
    await until(`!!document.querySelector('.lp-hero')`);
    ok(await js(`document.documentElement.lang === 'de' && /Runde/.test(document.body.textContent)`), "the German page speaks German");
    ok(outside.length === 0, "the page asked the net for nothing: " + outside.slice(0, 3).join(", "));
    ok(errors.length === 0, "no errors or warnings in the page: " + errors.slice(0, 3).join(" | "));
  } catch (err) {
    failed++;
    console.log("FAIL (threw)", err.stack || err);
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
    console.log(`${failed ? "FAIL" : "ok"} web player: ${passed} passed, ${failed} failed`);
    app.exit(failed ? 1 : 0);
  }
});
