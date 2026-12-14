// 0.8.3: the «Web page» share of an exam with a learning path is the player itself: one HTML file
// that plays the course in any browser (phone included), keeps its progress in that browser
// (localStorage), follows light and dark, and loads nothing from the net. It carries the course
// as the .aced file does (never the person's progress, settings, books or file paths).
//
// The player's own modules (ui/learn.js, ui/i18n.js, KaTeX when the course has formulas) travel
// inside the page as text; a few lines turn them into modules with blob: URLs. The parts of
// learn.js that belong to the app window (Preact, the book) get empty stand-ins: the page only
// calls mountPlayer.
const fs = require("fs");
const path = require("path");

const UI = path.join(__dirname, "..", "ui");
const read = (...p) => fs.readFileSync(path.join(UI, ...p), "utf8");
const b64 = (...p) => fs.readFileSync(path.join(UI, ...p)).toString("base64");
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
/** Text inside <script type="text/plain">: only "</script" could end it early. */
const raw = (s) => String(s).replace(/<\/(script)/gi, "<\\/$1");

const STUB_BITS = `export const html = () => null; export const useState = (v) => [v, () => {}]; export const useEffect = () => {}; export const useRef = (v) => ({ current: v }); export const RunNote = () => null; export const materialOf = () => null; export const printed = (m, p) => p;`;
const STUB_BOOK = `export const Book = () => null;`;
const STUB_KATEX = `export default { renderToString: (s) => s.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]) };`;

function dateText(iso, lang) {
  if (!iso) return "";
  const d = new Date(iso + "T12:00:00");
  if (Number.isNaN(d.getTime())) return "";
  return new Intl.DateTimeFormat(lang === "de" ? "de-CH" : "en-GB", { weekday: "short", day: "numeric", month: lang === "de" ? "numeric" : "short" }).format(d);
}

/** The page for an exam with a course. Throws "unknown" without one. */
function playerPage(exam, { lang = "en" } = {}) {
  if (!exam || !exam.course) throw Object.assign(new Error("unknown"), { code: "unknown" });
  const course = exam.course;
  const json = JSON.stringify(course);
  const withMath = /\$/.test(json);
  let css = read("learn.css").replace('url("vendor/parkinsans.woff2")', `url("data:font/woff2;base64,${b64("vendor", "parkinsans.woff2")}")`);
  if (withMath) {
    css += read("vendor", "katex", "katex.min.css").replace(/url\(fonts\/([^)]+?\.woff2)\)/g, (_, f) => `url(data:font/woff2;base64,${b64("vendor", "katex", "fonts", f)})`).replace(/,url\(fonts\/[^)]+?\.(woff|ttf)\) format\("(woff|truetype)"\)/g, "");
  }
  const page = {
    lang: lang === "de" ? "de" : "en",
    key: "aced-web:" + (course.id || exam.id || exam.name),
    date: dateText(exam.date, lang),
    name: exam.name || "",
    scale: exam.scale || "ch",
  };
  const mods = {
    "./i18n.js": read("i18n.js"),
    "./bits.js": STUB_BITS,
    "./book.js": STUB_BOOK,
    "./vendor/katex/katex.mjs": withMath ? read("vendor", "katex", "katex.mjs") : STUB_KATEX,
    learn: read("learn.js"),
  };
  const title = course.exam?.title || exam.name || "Aced";
  return withCsp(`<!DOCTYPE html>
<html lang="${page.lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="generator" content="Aced">
<meta http-equiv="Content-Security-Policy" content="__CSP__">
<title>${esc(title)}</title>
<style>
html, body { margin: 0; height: 100%; }
body { font-family: "Parkinsans", ui-rounded, -apple-system, system-ui, sans-serif; }
${css}
.lp-web-foot { max-width: 700px; margin: 0 auto; padding: 0 20px 28px; font: 13px/1.5 var(--lp-f); color: var(--lp-muted); }
.lp-web-foot a { color: inherit; }
.lp-web-foot .lp-keys { display: none; }
@media (hover: hover) and (pointer: fine) { .lp-web-foot .lp-keys { display: block; } }
</style>
</head>
<body class="learning">
<main class="lp-wrap"><div class="lp-main"><div class="lp" id="player"><noscript>This page needs JavaScript to play the learning path.</noscript></div>
<p class="lp-web-foot">${page.lang === "de" ? "Gemacht mit Aced · dein Fortschritt bleibt in diesem Browser" : "Made with Aced · your progress stays in this browser"} · <a href="https://uyarid.com" rel="noopener">uyarid.com</a></p></div></main>
<script type="application/json" id="aced-course">${raw(json)}</script>
<script type="application/json" id="aced-page">${raw(JSON.stringify(page))}</script>
${Object.entries(mods).map(([name, src]) => `<script type="text/plain" data-mod="${esc(name)}">${raw(src)}</script>`).join("\n")}
<script type="module">
window.aced = { name: "Aced" };
const text = (name) => document.querySelector('script[data-mod="' + name + '"]').textContent;
const urls = {};
for (const name of ["./i18n.js", "./bits.js", "./book.js", "./vendor/katex/katex.mjs"]) urls[name] = URL.createObjectURL(new Blob([text(name)], { type: "text/javascript" }));
let learn = text("learn");
for (const [name, url] of Object.entries(urls)) learn = learn.split('"' + name + '"').join('"' + url + '"');
const [{ mountPlayer }, i18n] = await Promise.all([import(URL.createObjectURL(new Blob([learn], { type: "text/javascript" }))), import(urls["./i18n.js"])]);
const course = JSON.parse(document.getElementById("aced-course").textContent);
const page = JSON.parse(document.getElementById("aced-page").textContent);
i18n.setLang(page.lang);
let learnState = null;
try { learnState = JSON.parse(localStorage.getItem(page.key) || "null"); } catch {}
const root = document.getElementById("player");
window.__learn = mountPlayer(root, {
  course,
  learn: learnState,
  scale: page.scale,
  date: page.date,
  examName: page.name,
  undo: false,
  save: (s) => { try { localStorage.setItem(page.key, JSON.stringify(s)); } catch {} },
  openBook: () => {},
  bookable: () => false,
  pageText: (src) => i18n.t("lp_inBook", src.page),
  undoCourse: () => {},
  toPlan: () => {},
  busy: () => false,
});
</script>
</body>
</html>
`);
}

/**
 * The page's policy: its one inline script by its hash, the player's modules as blob: URLs, its
 * own styles and fonts; nothing from the net, no forms, no frames.
 */
function withCsp(page) {
  const loader = /<script type="module">([\s\S]*?)<\/script>/.exec(page)[1];
  const hash = require("crypto").createHash("sha256").update(loader, "utf8").digest("base64");
  const csp = `default-src 'none'; script-src 'sha256-${hash}' blob:; style-src 'unsafe-inline'; font-src data:; img-src data:; base-uri 'none'; form-action 'none'`;
  return page.replace("__CSP__", csp);
}

module.exports = { playerPage };
