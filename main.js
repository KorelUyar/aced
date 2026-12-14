const { app, BrowserWindow, ipcMain, shell, nativeTheme, Menu, dialog, session, protocol, net, clipboard, ShareMenu } = require("electron");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { pathToFileURL, fileURLToPath } = require("url");
const brand = require("./src/brand");
const store = require("./src/store");
const move = require("./src/move");
const files = require("./src/files");
const formats = require("./src/formats");
const convert = require("./src/convert");
const see = require("./src/see");
const share = require("./src/share");
const macShare = require("./src/mac-share");
const link = require("./src/link");
const ink = require("./src/ink");
const { examPage, footerOf } = require("./src/export");
const { playerPage } = require("./src/webplayer");
const { print } = require("./src/print");
const ocr = require("./src/ocr");
const secrets = require("./src/secrets");
const planner = require("./src/planner");
const tasks = require("./src/tasks");
const engine = require("./src/engine");
const ai = require("./src/ai");
const models = require("./src/ai/models");
const claudeCode = require("./src/ai/claude-code");
const { origin } = require("./src/address");
// 0.7 (builder B): cards, and the final exam built like a real test.
const cardDeck = require("./src/cards");
const finalExam = require("./src/exam");
const prompts = require("./src/prompts");
const courseModel = require("./src/course"); // 0.8: the learning path

// Settings for the Anthropic SDK that may sit in the environment (another server, extra
// headers) have no say in this app.
require("./src/ai/anthropic").ignoreEnvironment();

// The book is drawn inside the app's own page (ui/book.js). Its bytes come through this
// address, which serves nothing but the copies of PDFs in the app's library.
// Files that are not PDFs are printed to one by a locked-down hidden page, served from
// "aced-print" (see src/print.js), which only ever hands out the page being printed.
protocol.registerSchemesAsPrivileged([
  { scheme: "aced-book", privileges: { supportFetchAPI: true, stream: true, corsEnabled: true } },
  { scheme: "aced-print", privileges: { standard: true, secure: true } },
]);

// Only one copy of the app at a time: two would overwrite each other's file.
const single = app.requestSingleInstanceLock();
if (!single) app.quit();
app.on("second-instance", () => {
  if (!win || win.isDestroyed()) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
});

// `--sample` (or ACED_SAMPLE=1) starts with invented exams kept in memory only. It is how the
// screenshots are made; nothing is read from or written to the person's real data.
const SAMPLE = process.argv.includes("--sample") || process.env.ACED_SAMPLE === "1";

let win;
const jobs = new Map(); // AbortController -> exam id: everything under way that "Cancel" must reach
// What is running, per exam: { kind, stage, title, done, total, startedAt }. The window shows it
// wherever the person is, and nothing is started twice.
const runs = new Map();

const isMac = process.platform === "darwin";
const colors = () =>
  nativeTheme.shouldUseDarkColors
    ? { background: "#0e1116", symbols: "#f4f6fa" }
    : { background: "#f4f5f7", symbols: "#14161b" };

function applyAppearance(value) {
  nativeTheme.themeSource = value === "light" || value === "dark" ? value : "system";
}

/** German on a German Mac, English everywhere else. (ACED_LANG stands in for the Mac's language in tests.) */
function systemLang() {
  const forced = !app.isPackaged && process.env.ACED_LANG;
  const first = forced || (app.getPreferredSystemLanguages ? app.getPreferredSystemLanguages()[0] : "") || app.getLocale() || "en";
  return first.toLowerCase().startsWith("de") ? "de" : "en";
}

function createWindow() {
  win = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 820,
    minHeight: 600,
    titleBarStyle: isMac ? "hiddenInset" : "hidden",
    ...(isMac
      ? { trafficLightPosition: { x: 18, y: 19 } }
      : { titleBarOverlay: { color: colors().background, symbolColor: colors().symbols, height: 52 } }),
    backgroundColor: colors().background,
    title: brand.name,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      additionalArguments: [`--aced-name=${brand.name}`, `--aced-sample=${SAMPLE ? 1 : 0}`],
    },
  });
  win.once("ready-to-show", () => win.show());
  nativeTheme.on("updated", () => {
    if (!win || win.isDestroyed()) return;
    const c = colors();
    win.setBackgroundColor(c.background);
    if (!isMac) win.setTitleBarOverlay({ color: c.background, symbolColor: c.symbols, height: 52 });
  });
  win.on("closed", () => app.quit());
  win.loadFile(path.join(__dirname, "ui", "index.html"));
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith("https://")) shell.openExternal(url);
    return { action: "deny" };
  });
  // The page never leaves the app's own files (a file dropped beside the drop area would otherwise open).
  win.webContents.on("will-navigate", (e) => e.preventDefault());
}

/** The app's own menu: what a Mac app has, and nothing that reloads the page or opens developer tools. */
function buildMenu() {
  const de = store.settings().lang === "de";
  const tell = (what) => () => win && !win.isDestroyed() && win.webContents.send("menu", what);
  const template = [
    ...(isMac
      ? [
          {
            label: brand.name,
            submenu: [
              { role: "about", label: de ? `Über ${brand.name}` : `About ${brand.name}` },
              { type: "separator" },
              { label: de ? "Einstellungen …" : "Settings…", accelerator: "Cmd+,", click: tell("settings") },
              { type: "separator" },
              { role: "hide", label: de ? `${brand.name} ausblenden` : `Hide ${brand.name}` },
              { role: "hideOthers", label: de ? "Andere ausblenden" : "Hide Others" },
              { role: "unhide", label: de ? "Alle einblenden" : "Show All" },
              { type: "separator" },
              { role: "quit", label: de ? `${brand.name} beenden` : `Quit ${brand.name}` },
            ],
          },
        ]
      : []),
    {
      label: de ? "Ablage" : "File",
      submenu: [
        { label: de ? "Neue Prüfung" : "New Exam", accelerator: "CmdOrCtrl+N", click: tell("new") },
        { label: de ? "Geteilte Prüfung öffnen …" : "Open Shared Exam…", accelerator: "CmdOrCtrl+O", click: () => chooseShared() },
        ...(isMac ? [] : [{ label: de ? "Einstellungen …" : "Settings…", accelerator: "Ctrl+,", click: tell("settings") }, { type: "separator" }, { role: "quit" }]),
      ],
    },
    {
      label: de ? "Bearbeiten" : "Edit",
      submenu: [
        { role: "undo", label: de ? "Widerrufen" : "Undo" },
        { role: "redo", label: de ? "Wiederholen" : "Redo" },
        { type: "separator" },
        { role: "cut", label: de ? "Ausschneiden" : "Cut" },
        { role: "copy", label: de ? "Kopieren" : "Copy" },
        { role: "paste", label: de ? "Einsetzen" : "Paste" },
        { role: "selectAll", label: de ? "Alles auswählen" : "Select All" },
      ],
    },
    {
      label: de ? "Darstellung" : "View",
      submenu: [
        { role: "resetZoom", label: de ? "Originalgrösse" : "Actual Size" },
        { role: "zoomIn", label: de ? "Vergrössern" : "Zoom In" },
        { role: "zoomOut", label: de ? "Verkleinern" : "Zoom Out" },
        { type: "separator" },
        { role: "togglefullscreen", label: de ? "Vollbild" : "Toggle Full Screen" },
      ],
    },
    { label: de ? "Fenster" : "Window", submenu: [{ role: "minimize", label: de ? "Im Dock ablegen" : "Minimize" }, { role: "zoom", label: de ? "Zoomen" : "Zoom" }] },
    { role: "help", label: de ? "Hilfe" : "Help", submenu: [{ label: de ? `${brand.name} auf GitHub` : `${brand.name} on GitHub`, click: () => shell.openExternal(brand.home) }] },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

app.setName(brand.name);

// A file opened from the Finder (a double-click on an Aced file, or anything dropped on the Dock
// icon). Files that come before the window is ready wait for it.
const waiting = [];
let ready = false;
app.on("open-file", (e, file) => {
  e.preventDefault();
  if (ready) openFromFinder([file]);
  else waiting.push(file);
});

// A link to a shared exam ("aced://s/<id>#<key>", which the page a link opens hands over):
// fetched from Aced's own share service, unlocked here, and opened like an Aced file from the
// Finder. Links that come before the window is ready wait for it.
const waitingLinks = [];
app.on("open-url", (e, url) => {
  e.preventDefault();
  if (ready) openLink(url);
  else if (waitingLinks.length < 10) waitingLinks.push(url);
});

// Files from the Finder that are not Aced files: material for the exam on screen. The window
// says which exam that is (or that none is open); the paths stay here.
const handed = new Map();
function openFromFinder(paths) {
  const isAced = (p) => path.extname(p).toLowerCase() === ".aced";
  if (paths.some(isAced)) openShared(paths.filter(isAced));
  const others = paths.filter((p) => !isAced(p));
  if (!others.length) return;
  const token = require("crypto").randomUUID();
  handed.set(token, others);
  tell("handed", { token, names: others.map((p) => path.basename(p)) });
}

app.whenReady().then(() => {
  if (!single) return;
  // Nothing in this app needs the camera, the location or any other permission a page can ask for.
  session.defaultSession.setPermissionRequestHandler((_contents, _permission, answer) => answer(false));
  session.defaultSession.setPermissionCheckHandler(() => false);
  // The book panel asks for a large file in parts (a 300 MB scan need not sit in memory whole):
  // a request with a Range gets exactly that part, said the way a web server says it.
  protocol.handle("aced-book", async (request) => {
    const url = new URL(request.url);
    const name = url.pathname.replace(/^\/+/, "");
    // "parts": what pdf.js needs to draw a page, from the app's own files, by exact name.
    if (url.hostname === "parts") {
      const part = /^(wasm|cmaps|iccs|standard_fonts)\/[A-Za-z0-9][A-Za-z0-9._-]*$/.test(name) ? path.join(__dirname, "ui", "vendor", "pdfjs", name) : null;
      return part && fs.existsSync(part) ? net.fetch(pathToFileURL(part).href) : new Response("not found", { status: 404 });
    }
    const file = url.hostname === "book" && /^[a-f0-9]{64}$/.test(name) ? files.pdfPath(name) : null;
    if (!file || !fs.existsSync(file)) return new Response("not found", { status: 404 });
    const size = fs.statSync(file).size;
    const headers = { "Content-Type": "application/pdf", "Accept-Ranges": "bytes" };
    const range = /^bytes=(\d+)-(\d*)$/.exec(request.headers.get("Range") || "");
    if (!range) return new Response((await net.fetch(pathToFileURL(file).href)).body, { headers: { ...headers, "Content-Length": String(size) } });
    const from = Number(range[1]);
    const to = Math.min(range[2] ? Number(range[2]) : size - 1, size - 1);
    if (from > to) return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${size}` } });
    const part = await net.fetch(pathToFileURL(file).href, { headers: { Range: `bytes=${from}-${to}` } });
    return new Response(part.body, { status: 206, headers: { ...headers, "Content-Length": String(to - from + 1), "Content-Range": `bytes ${from}-${to}/${size}` } });
  });
  // Run from the source folder, the Dock would show Electron's icon.
  const devIcon = path.join(__dirname, "build", "icon.png");
  if (isMac && !app.isPackaged && fs.existsSync(devIcon)) app.dock?.setIcon(devIcon);
  const userData = app.getPath("userData");
  files.init(SAMPLE ? fs.mkdtempSync(path.join(os.tmpdir(), "aced-sample-")) : userData);
  ink.init(userData, { sample: SAMPLE });
  // Test runs from the source folder can keep keys in memory only (ACED_KEYS=memory), so they
  // leave nothing in the keychain. The app people install always stores them.
  secrets.init(userData, { persist: !SAMPLE && !(process.env.ACED_KEYS === "memory" && !app.isPackaged) });
  // What a person had in Spurt (the app's earlier name) comes along on the first start.
  // (ACED_OLD_DATA names that folder in tests; the installed app looks where Spurt kept it.)
  const oldData = app.isPackaged ? path.join(app.getPath("appData"), "Spurt") : process.env.ACED_OLD_DATA || null;
  let moved = null;
  try {
    moved = SAMPLE ? null : move.fromSpurt(userData, oldData);
  } catch (err) {
    moved = { failed: String(err && err.message) };
  }
  store.init({ dir: userData, sample: SAMPLE, systemLang: systemLang() });
  if (moved) store.noteMove(moved);
  ai.init(() => store.settings());
  // Whatever an earlier run left without an owner goes. Not while the data file is unreadable:
  // then nothing is known to be without an owner.
  if (!SAMPLE && !store.problem()) prune();
  // Files handed to AirDrop, Messages, Mail or the clipboard, two days ago or more.
  setTimeout(() => {
    try {
      macShare.pruneKept();
    } catch {
      // the next start tries again
    }
  }, 3000);
  applyAppearance(store.settings().appearance);
  buildMenu();
  createWindow();
  ready = true;
  win.webContents.once("did-finish-load", () => {
    if (waiting.length) openFromFinder(waiting.splice(0));
    for (const url of waitingLinks.splice(0)) openLink(url);
  });
  // The first time after an install or an update, macOS needs about a minute to get its text
  // recognition ready. That is started now, quietly, so it is done by the time a book without
  // text is added. (Only in the installed app: test runs do not need it.)
  if (app.isPackaged && !SAMPLE && ocr.available()) setTimeout(() => ocr.prepare().catch(() => {}), 4000);
  app.on("activate", () => {
    if (!win || win.isDestroyed()) createWindow();
  });
});

app.on("window-all-closed", () => app.quit());
// Nothing that was started outlives the app: requests are cancelled, Claude Code processes stopped.
app.on("before-quit", () => {
  for (const dir of shareDirs) fs.rmSync(dir, { recursive: true, force: true });
  for (const controller of jobs.keys()) controller.abort();
  claudeCode.stopAll();
});

// ---------------------------------------------------------------- IPC

/** Deletes what no exam uses any more: book copies, texts, kept answers, and what was written in a book. */
function prune() {
  const refs = store.references();
  files.prune(refs);
  ink.prune(refs.hashes);
}

const coded = (code, detail) => Object.assign(new Error(code), { code, detail });
// Only the app's own page, in its own window, may ask for anything.
const fromApp = (e) => win && !win.isDestroyed() && e.sender === win.webContents && e.senderFrame === win.webContents.mainFrame;
const wrap = (fn) => async (e, ...args) => {
  try {
    if (!fromApp(e)) throw coded("unknown");
    return { ok: true, value: await fn(...args) };
  } catch (err) {
    return { ok: false, error: err.code || "unknown", detail: String(err.detail || (err.code ? "" : err.message) || "").slice(0, 400) };
  }
};
const handle = (channel, fn) => ipcMain.handle(channel, wrap(fn));
const tell = (channel, payload) => win && !win.isDestroyed() && win.webContents.send(channel, payload);
// Tokens are counted per exam, and where the price is known (Anthropic's own models) the cost.
const usageOf = (id) => (u) => {
  const { provider, model } = ai.config();
  const price = models.price(provider, model);
  store.addUsage(id, { ...u, cost: u.cost === undefined && price ? models.cost(price, u) : u.cost });
};
// Every kept answer is noted with its exam, so deleting the exam deletes it too.
const tracked = (id, signal) => ({ onUsage: usageOf(id), onKey: (key) => store.addAnswer(id, key), signal });

/**
 * Runs something for an exam that takes a while and that "Cancel" can stop. Only one thing
 * runs per exam; the window is told what it is at every change. `fn(signal, say)`: `say`
 * updates what is shown (a stage, how many pages are read).
 */
async function run(id, kind, fn) {
  if (runs.has(id)) throw coded("busy");
  const controller = new AbortController();
  const say = (patch) => {
    if (!runs.has(id)) return;
    runs.set(id, { ...runs.get(id), ...patch });
    tell("runs", Object.fromEntries(runs));
  };
  jobs.set(controller, id);
  runs.set(id, { kind, stage: kind, startedAt: Date.now() });
  tell("runs", Object.fromEntries(runs));
  try {
    return await fn(controller.signal, say);
  } finally {
    jobs.delete(controller);
    runs.delete(id);
    tell("runs", Object.fromEntries(runs));
  }
}
const today = () => planner.todayIso();
// The material the AI is reading right now, per exam (see "material: the AI reads pictures").
const reading = new Map(); // exam id -> Set of material ids
const decorate = (v) => ({ ...v, reading: [...(reading.get(v.id) || [])] });
const view = (id) => decorate(store.view(store.exam(id)));
/** Something changed in an exam without the window asking (the AI read a picture): the window gets the exam anew. */
const tellExam = (id) => {
  try {
    tell("exam", view(id));
  } catch {
    // the exam was deleted meanwhile
  }
};

handle("state", async () => ({ settings: store.settings(), exams: store.exams().map(decorate), ai: await ai.status(), runs: Object.fromEntries(runs), damaged: store.problem() }));

// The data file could not be read: the person chooses the backup or an empty start. The
// unreadable file is kept under another name either way.
handle("data:recover", (how) => {
  store.recover(how === "backup" ? "backup" : "empty", systemLang());
  if (!SAMPLE) prune();
  buildMenu();
});
handle("data:reveal", () => shell.showItemInFolder(path.join(app.getPath("userData"), "aced.json")));

handle("settings:set", async (patch) => {
  const before = origin(store.settings().ai.baseURL);
  const next = store.setSettings(patch);
  // Whether the AI can see is found out again for what is chosen now.
  if (patch.ai) ai.forgetSight();
  // The key for "another server" belongs to that server: at a new address it is forgotten.
  if (origin(next.ai.baseURL) !== before) await secrets.set("openai", "");
  applyAppearance(next.appearance);
  if (patch.lang) buildMenu();
  return { settings: next, ai: await ai.status() };
});
handle("ai:key", async (provider, key) => {
  if (!["anthropic", "openrouter", "openai"].includes(provider)) throw coded("unknown");
  await secrets.set(provider, key);
  ai.forgetSight();
  return ai.status();
});
handle("ai:test", () => ai.test());
// Claude Code on this Mac: installed? signed in? And its own sign-in, started for the person.
handle("claude:status", () => claudeCode.status());
handle("claude:signIn", () => claudeCode.signIn(store.settings().lang));
handle("claude:setup", () => shell.openExternal(claudeCode.SETUP_PAGE));

handle("exam:create", (draft) => decorate(store.view(store.createExam(draft))));
handle("exam:edit", (id, draft) => decorate(store.view(store.editExam(id, draft))));
handle("exam:delete", (id) => {
  for (const [controller, examId] of jobs) if (examId === id) controller.abort();
  store.deleteExam(id);
  // Its book copies, the text read from them, the answers kept for it and what was written in its books go too, unless another exam uses them.
  if (!SAMPLE) prune();
});

// ------------------------------------------------ material

const GUESS = [
  ["objectives", /lernziel|objective|ziele|kompetenz|syllabus/i],
  ["oldExam", /pr(ü|ue)fung|exam|klausur|test|probe/i],
  ["slides", /folien|slides|pr(ä|ae)sentation|foliensatz/i],
  ["notes", /notiz|notes|zusammenfassung|summary|skript/i],
];
const SLIDES = new Set(["pptx", "ppt", "odp"]);
const guessKind = (item, title) => (item.pages > 40 ? "book" : (GUESS.find(([, re]) => re.test(title)) || [SLIDES.has(item.from) || item.format === "key" ? "slides" : "book"])[0]);

const MOST_FILES = 200; // files taken from one drop, choice, paste or folder
const MOST_DOCUMENTS = 40; // of them, files other than pictures (each is read on its own)
const MOST_DEPTH = 4; // folders inside folders
const natural = (a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });

/**
 * The files behind what was dropped or chosen: folders opened (four deep), what macOS and Office
 * leave in folders left out. A symbolic link is never followed, at the top or inside a folder
 * (an unpacked archive can hold one pointing at any file on this Mac): the person is told, once
 * for all of them.
 */
function expand(paths, problems) {
  const out = [];
  const links = [];
  let over = 0;
  const visit = (p, depth) => {
    const name = path.basename(p);
    if (depth > 0 && formats.isJunk(name)) return;
    const id = formats.identify(p);
    if (id.why === "link") {
      links.push(name);
      return;
    }
    if (id.kind === "folder") {
      if (depth >= MOST_DEPTH) return;
      let names = [];
      try {
        names = fs.readdirSync(p);
      } catch {
        problems.push({ title: name, code: "unreadable" });
        return;
      }
      for (const n of names.sort(natural)) visit(path.join(p, n), depth + 1);
      return;
    }
    if (out.length >= MOST_FILES) {
      over++;
      return;
    }
    out.push({ file: p, ...id });
  };
  for (const p of paths) visit(p, 0);
  if (links.length) problems.push({ title: links[0], code: links.length > 1 ? "links" : "link", detail: links.length > 1 ? links.slice(0, 6).map((n) => `“${n}”`).join(", ") + (links.length > 6 ? " …" : "") : "" });
  if (over) problems.push({ title: "", code: "tooMany", detail: String(MOST_FILES) });
  return out;
}

/** Pictures in the order they were taken: the time in the picture, else when the file was made, then by name. */
async function inOrderTaken(pictures, signal) {
  const info = await convert.pictureInfo(pictures.map((p) => p.file), signal).catch(() => []);
  return pictures
    .map((p, i) => {
      const taken = info[i] && info[i].taken ? Date.parse(info[i].taken) : NaN;
      let made = NaN;
      try {
        made = fs.statSync(p.file).birthtimeMs;
      } catch {
        // gone meanwhile: it fails later, with its name
      }
      return { ...p, time: Number.isFinite(taken) ? taken : made };
    })
    .sort((a, b) => (a.time || 0) - (b.time || 0) || natural(path.basename(a.file), path.basename(b.file)));
}

/** An error while adding, as a code the interface has a sentence for. */
const problemCode = (err) => {
  const code = err.code || err.message;
  if (["unsupported", "empty", "zip", "protected", "tooLarge", "tooManyPixels", "link"].includes(code)) return code;
  return /password/i.test(err.message) ? "protected" : "unreadable";
};

/**
 * Adds files: folders are opened, pictures added together become one document (in the order
 * they were taken), everything else is read file by file. Whatever could not be added, or
 * was there already, comes back as `problems` with a reason each. `names`: what to call files
 * that have no name of their own (a pasted screenshot). Pictures are read by the AI right after.
 */
function addFiles(id, paths, { names = new Map() } = {}) {
  return run(id, "read", async (signal, say) => {
    const problems = [];
    const lang = store.settings().lang;
    const shown = (file) => names.get(file) || path.basename(file);
    let items = expand(paths, problems);
    // An Aced file is an exam a friend shared: it becomes an exam of its own. One inside a
    // folder is left out (a folder is material for this exam), and the person is told.
    const top = new Set(paths);
    for (const x of items) if (x.ext === "aced" && !top.has(x.file)) problems.push({ title: shown(x.file), code: "aceInFolder" });
    const shared = items.filter((x) => x.ext === "aced" && top.has(x.file));
    items = items.filter((x) => x.ext !== "aced");
    let opened = null;
    if (shared.length) {
      const r = await importShared(shared.map((x) => x.file), { signal });
      problems.push(...r.problems);
      opened = r.id;
    }
    for (const it of items.filter((x) => !x.kind)) problems.push({ title: shown(it.file), code: it.why === "zip" || it.why === "empty" ? it.why : "unsupported" });
    const pictures = items.filter((x) => x.kind === "picture");
    const others = items.filter((x) => x.kind && x.kind !== "picture");
    if (others.length > MOST_DOCUMENTS) problems.push({ title: "", code: "tooMany", detail: String(MOST_DOCUMENTS) });
    const progress = (title) => (done, total, phase, state) => say({ stage: "read", phase, state, title, done, total });
    const keep = (item, title) => {
      const already = store.addMaterial(id, item, guessKind(item, title));
      if (already) problems.push({ title, code: "duplicate", detail: already });
      else {
        if (item.cut) problems.push({ title, code: item.from === "xlsx" || item.from === "xls" || item.from === "ods" || item.from === "csv" ? "sheetCut" : "cut" });
        if (item.partial) problems.push({ title, code: "partial" });
        if (item.missingPictures) problems.push({ title, code: "missingPictures" });
        if (item.leftOut) problems.push({ title, code: "leftOut" });
      }
    };
    if (pictures.length) {
      const ordered = await inOrderTaken(pictures, signal);
      const title = shown(ordered[0].file);
      try {
        say({ stage: "read", phase: "convert", title, done: 0, total: 0 });
        const item = await files.addPictures(ordered.map((p) => p.file), progress(title), signal, { lang });
        for (const f of item.failed) problems.push({ title: shown(f.file), code: f.why === "large" ? "tooManyPixels" : "unreadable", detail: f.size });
        delete item.failed;
        // A pasted picture is named for what it is, not for the file it was kept in on the way.
        const first = ordered.find((p) => names.has(p.file));
        if (first) item.title = item.title.replace(path.basename(first.file, path.extname(first.file)), names.get(first.file));
        keep(item, item.title);
      } catch (err) {
        if (err.code === "cancelled") return { exam: view(id), problems };
        problems.push({ title, code: problemCode(err), detail: err.detail || "" });
      }
    }
    for (const it of others.slice(0, MOST_DOCUMENTS)) {
      const title = shown(it.file);
      try {
        say({ stage: "read", phase: it.kind === "pdf" ? "read" : "convert", title, done: 0, total: 0 });
        const item = await files.add(it.file, progress(title), signal, { lang });
        if (names.has(it.file)) item.title = names.get(it.file);
        keep(item, title);
      } catch (err) {
        if (err.code === "cancelled") break;
        problems.push({ title, code: problemCode(err), detail: err.detail || "" });
      }
    }
    // Right after, in the background: the AI reads what is only pictures.
    readPictures(id);
    // The same sentence twice says nothing new.
    const said = new Set();
    return { exam: view(id), problems: problems.filter((p) => !said.has(JSON.stringify(p)) && said.add(JSON.stringify(p))), opened: opened ? view(opened) : null };
  });
}

handle("material:choose", async (id) => {
  // Every file can be chosen, and folders too: what cannot be read is said, not hidden.
  const r = await dialog.showOpenDialog(win, { properties: ["openFile", "openDirectory", "multiSelections"] });
  return r.canceled ? { exam: view(id), problems: [] } : addFiles(id, r.filePaths);
});
handle("material:add", (id, paths) => addFiles(id, (Array.isArray(paths) ? paths : []).filter((p) => typeof p === "string" && p)));

// Pasted and dropped data that is not a file on disk (a screenshot on the clipboard, a picture
// dragged out of a browser) is kept in a folder of the app's own until it has been added.
const pasteFolder = () => fs.mkdtempSync(path.join(app.getPath("temp"), "aced-pasted-"));
const safeName = (name, fallback) => String(name || "").replace(/[\/:\u0000-\u001f]/g, " ").replace(/^\.+/, "").trim().slice(0, 120) || fallback;
const EXT_OF_TYPE = { "image/png": ".png", "image/jpeg": ".jpg", "image/gif": ".gif", "image/webp": ".webp", "image/heic": ".heic", "image/tiff": ".tiff", "image/bmp": ".bmp", "image/svg+xml": ".svg", "application/pdf": ".pdf", "text/plain": ".txt", "text/html": ".html" };
const pastedName = (lang) => {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  return `${lang === "de" ? "Eingefügtes Bild" : "Pasted picture"} ${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}.${pad(d.getMinutes())}.${pad(d.getSeconds())}`;
};

/**
 * What is on the clipboard: files copied in the Finder (⌘C: every one of them, by its address),
 * else a picture (a screenshot taken with ⌃⇧⌘4, a picture copied in Preview, Photos or a
 * browser), else text. Returns { files } | { image, ext } | { text } | {}.
 */
async function fromClipboard() {
  let items = [];
  try {
    items = await clipboard.read();
  } catch {
    return {};
  }
  const read = async (item, type) => item.getType(type).catch(() => null);
  // Files copied in the Finder come as a list of file addresses with the Finder's own list of
  // file names beside it. A link (a bookmark, "Copy Link" in a browser, a file:// address in
  // text) is not a file that was copied: its address is never opened, it stays text.
  const raw = (item, name) => item.types.includes(`electron application/osclipboard;format="${name}"`);
  const isLink = (item) =>
    item.types.includes("electron application/bookmark") || raw(item, "WebURLsWithTitlesPboardType") || raw(item, "CorePasteboardFlavorType 0x75726C20") || raw(item, "CorePasteboardFlavorType 0x75726C6E");
  const files = [];
  for (const item of items) {
    if (!item.types.includes("text/uri-list") || !raw(item, "NSFilenamesPboardType") || isLink(item)) continue;
    const list = await read(item, "text/uri-list");
    for (const line of String(list ? await list.text() : "").split(/\r?\n/)) {
      if (!line.startsWith("file://")) continue;
      try {
        files.push(fileURLToPath(line.trim()));
      } catch {
        // not an address of a file
      }
    }
  }
  const existing = files.filter((p) => fs.existsSync(p));
  if (existing.length) return { files: existing };
  for (const item of items) {
    const type = item.types.includes("image/png") ? "image/png" : item.types.find((t) => /tiff/i.test(t));
    if (!type) continue;
    const blob = await read(item, type);
    if (blob && blob.size > 0 && blob.size <= 200 * 1024 * 1024) return { image: Buffer.from(await blob.arrayBuffer()), ext: type === "image/png" ? ".png" : ".tiff" };
  }
  for (const item of items) {
    if (!item.types.includes("text/plain")) continue;
    const blob = await read(item, "text/plain");
    const text = blob ? await blob.text() : "";
    if (text.trim()) return { text };
  }
  return {};
}

/**
 * ⌘V on the material: files copied in the Finder are added as files; a picture as a picture;
 * text comes back so the window can open it in the box for pasted text.
 */
handle("material:paste", async (id) => {
  const found = await fromClipboard();
  if (found.files) return addFiles(id, found.files);
  if (found.image) {
    const folder = pasteFolder();
    const name = pastedName(store.settings().lang);
    const file = path.join(folder, "pasted" + found.ext);
    fs.writeFileSync(file, found.image);
    try {
      return await addFiles(id, [file], { names: new Map([[file, name]]) });
    } finally {
      fs.rmSync(folder, { recursive: true, force: true });
    }
  }
  if (found.text) return { exam: view(id), problems: [], text: found.text.slice(0, 3000000) };
  return { exam: view(id), problems: [{ title: "", code: "emptyClipboard" }] };
});

/**
 * Dropped data without a place on disk: a picture dragged out of a browser or an app that
 * hands over the picture itself. At most 20 items of 60 MB each; they are written to the app's
 * own folder and added like files. (No path comes from the window here: only the bytes.)
 */
handle("material:bytes", async (id, items) => {
  if (!Array.isArray(items) || !items.length || items.length > 20) throw coded("unknown");
  const folder = pasteFolder();
  try {
    const names = new Map();
    const paths = items.map((item, i) => {
      const data = item && item.data;
      if (!(data instanceof Uint8Array) || data.length === 0 || data.length > 60 * 1024 * 1024) throw coded("unknown");
      const shownName = safeName(item.name, pastedName(store.settings().lang));
      const ext = path.extname(shownName) || EXT_OF_TYPE[String(item.type || "").toLowerCase()] || "";
      const file = path.join(folder, `${i + 1}${ext}`);
      fs.writeFileSync(file, data);
      names.set(file, path.basename(shownName, path.extname(shownName)) || shownName);
      return file;
    });
    return await addFiles(id, paths, { names });
  } finally {
    fs.rmSync(folder, { recursive: true, force: true });
  }
});

// ------------------------------------------------ material: the AI reads pictures

const readings = new Map(); // exam id -> the reading under way (a promise), so a run can wait for it

/**
 * Has the AI read the pictures of an exam's material, one document after the other, in the
 * background: the material just added, or (`ids`) the ones the person asked for again.
 * Nothing is asked of the person first (a document has at most twenty pages). The window is
 * told about every change. When the AI cannot see, fails or is not reachable, the text read on
 * this Mac stays, and the material says so.
 */
function readPictures(id, ids = null) {
  let exam;
  try {
    exam = store.exam(id);
  } catch {
    return;
  }
  const todo = exam.materials.filter((m) => see.eligible(m) && m.read !== "ai" && (ids ? ids.includes(m.id) : m.read === undefined)).map((m) => m.id);
  if (!todo.length) return;
  const mine = reading.get(id) || new Set();
  todo.forEach((m) => mine.add(m));
  reading.set(id, mine);
  tellExam(id);
  const before = readings.get(id) || Promise.resolve();
  const job = before.then(() => readEach(id, todo));
  readings.set(id, job);
  job.finally(() => {
    if (readings.get(id) === job) readings.delete(id);
  });
}

async function readEach(id, todo) {
  for (const materialId of todo) {
    const controller = new AbortController();
    jobs.set(controller, id);
    try {
      const m = store.exam(id).materials.find((x) => x.id === materialId);
      if (!m) continue;
      const text = files.readText(m.hash);
      // Read by an AI before (in another exam, or before an undo): nothing to ask again.
      if (text && text.reader === "ai") {
        store.patchMaterials(m.hash, { read: "ai", model: text.model, readFailed: undefined });
        continue;
      }
      const { provider, model: chosen } = ai.config();
      const price = models.price(provider, chosen);
      let cost = 0;
      let priced = false;
      const usage = usageOf(id);
      const onUsage = (u) => {
        usage(u);
        if (typeof u.cost === "number") {
          cost += u.cost;
          priced = true;
        } else if (price) {
          cost += models.cost(price, u);
          priced = true;
        }
      };
      const { pages, model } = await see.read(m, { signal: controller.signal, onUsage, onKey: (key) => store.addAnswer(id, key) });
      files.writeText(m.hash, { ...(text || { outline: [] }), pages, recognised: true, reader: "ai", model });
      store.patchMaterials(m.hash, {
        read: "ai",
        model,
        readFailed: undefined,
        chars: pages.reduce((sum, p) => sum + p.length, 0),
        scanned: files.textless(pages),
        offset: files.printedOffset(pages),
        ...(priced && provider !== "claudeCode" ? { readCost: cost } : {}),
      });
    } catch (err) {
      const known = ["cannotSee", "noProvider", "offline", "noKey", "badKey", "signIn", "usageLimit", "noClaudeCode", "noCredit", "rateLimit"];
      const busy = { slow: "offline", overloaded: "rateLimit", serverError: "rateLimit" };
      const code = err.code === "cancelled" ? "cancelled" : known.includes(err.code) ? err.code : busy[err.code] || "failed";
      try {
        const m = store.exam(id).materials.find((x) => x.id === materialId);
        if (m) store.patchMaterials(m.hash, { read: "local", readFailed: code });
      } catch {
        // the exam is gone
      }
    } finally {
      jobs.delete(controller);
      reading.get(id)?.delete(materialId);
      tellExam(id);
    }
  }
}

/** "Read with AI": another try for material the AI could not read. */
handle("material:see", (id, materialId) => {
  readPictures(id, [String(materialId)]);
  return view(id);
});

/** A title for pasted text: its own first words, so two pasted texts can be told apart. */
const titleOf = (text, fallback) => {
  const first = String(text).split("\n").map((l) => l.replace(/^[\s\-–•*#\d.)]+/, "").trim()).find(Boolean) || "";
  return first ? first.slice(0, 60) + (first.length > 60 ? "…" : "") : fallback;
};

handle("material:text", (id, kind, title, text) => {
  let item;
  try {
    item = files.addText(text, titleOf(text, String(title).slice(0, 80)));
  } catch {
    throw coded("empty");
  }
  const already = store.addMaterial(id, item, kind);
  if (already) throw coded("duplicate", already);
  return view(id);
});
/** The text of a pasted material, to look at or change. */
handle("material:read", (id, materialId) => {
  const m = store.exam(id).materials.find((x) => x.id === materialId);
  const data = m && m.type === "text" ? files.readText(m.hash) : null;
  if (!data) throw coded("unknown");
  return data.pages.join("\n\n");
});
/** A pasted text, changed: the new text takes the place of the old one. */
handle("material:retext", (id, materialId, text) => {
  const old = store.exam(id).materials.find((x) => x.id === materialId);
  if (!old || old.type !== "text") throw coded("unknown");
  let item;
  try {
    item = files.addText(text, titleOf(text, old.title));
  } catch {
    throw coded("empty");
  }
  if (item.hash === old.hash) return view(id);
  store.change(id, (exam) => {
    const at = exam.materials.findIndex((x) => x.id === materialId);
    if (exam.materials.some((x) => x.hash === item.hash)) exam.materials.splice(at, 1);
    else exam.materials[at] = { ...old, ...item };
    if (exam.strategy) exam.strategy.stale = true;
  });
  return view(id);
});
handle("material:kind", (id, materialId, kind) => decorate(store.view(store.setMaterialKind(id, materialId, kind))));
// Removing keeps the files until the app is next started, so "Undo" can bring the material back.
handle("material:remove", (id, materialId) => {
  const removed = store.exam(id).materials.find((m) => m.id === materialId) || null;
  return { exam: decorate(store.view(store.removeMaterial(id, materialId))), removed };
});
handle("material:restore", (id, item) => {
  if (!item || !/^[a-f0-9]{64}$/.test(String(item.hash)) || !files.readText(item.hash)) throw coded("unknown");
  const { id: materialId, kind, hash, type, title, pages, chars, offset, scanned, recognised } = item;
  const word = (v, re) => (typeof v === "string" && re.test(v) ? v : undefined);
  const extra = {
    from: word(item.from, /^[a-z]{2,10}$/),
    format: word(item.format, /^[a-z0-9]{1,10}$/),
    files: Number.isInteger(item.files) ? item.files : undefined,
    read: word(item.read, /^(ai|local)$/),
    model: word(item.model, /^[\w.:/@-]{1,120}$/),
    readCost: typeof item.readCost === "number" && Number.isFinite(item.readCost) ? item.readCost : undefined,
    readFailed: word(item.readFailed, /^[a-zA-Z]{1,30}$/),
    hiddenSheets: Array.isArray(item.hiddenSheets) ? item.hiddenSheets.filter((n) => typeof n === "string").slice(0, 50).map((n) => n.slice(0, 100)) : undefined,
    missingPictures: Number.isInteger(item.missingPictures) ? item.missingPictures : undefined,
    leftOut: Number.isInteger(item.leftOut) ? item.leftOut : undefined,
    cut: item.cut === true || undefined,
    partial: item.partial === true || undefined,
  };
  for (const k of Object.keys(extra)) if (extra[k] === undefined) delete extra[k];
  store.addMaterial(id, { id: String(materialId).slice(0, 8), hash, type: type === "pdf" ? "pdf" : "text", title: String(title).slice(0, 200), pages: Number(pages) || 1, chars: Number(chars) || 0, offset: Number(offset) || 0, scanned: Boolean(scanned), recognised: Boolean(recognised), ...extra }, kind);
  return view(id);
});

// ------------------------------------------------ sharing an exam

const shareDirs = new Set(); // made for a share; deleted when the app quits (the share menu may still be reading them)
const shareFolder = () => {
  const dir = share.tempDir();
  shareDirs.add(dir);
  return dir;
};

/**
 * The file to share: an Aced file, a PDF or a web page of the exam, in a folder of its own
 * (`dir`, or one deleted when the app quits). Resolves to its path, and the titles of material
 * that stayed home because no clean copy could be made of it.
 */
async function makeShare(id, output, chosen, dir = shareFolder()) {
  const exam = store.exam(id);
  if (!exam.strategy) throw coded("unknown");
  const lang = store.settings().lang;
  if (output === "aced") {
    const file = path.join(dir, share.fileName(exam.name, "aced"));
    const known = new Set(exam.materials.map((m) => m.id));
    const { bytes, left } = await share.packExam(exam, {
      chosen: (Array.isArray(chosen) ? chosen : []).filter((m) => known.has(m)),
      appVersion: app.getVersion(),
      files,
      ocr,
      dir,
    });
    fs.writeFileSync(file, bytes);
    return { file, left };
  }
  const html = path.join(dir, share.fileName(exam.name, "html"));
  // 0.8.3: with a learning path, the web page is the player (src/webplayer.js); the PDF stays the plan
  if (output === "web" && exam.course) {
    fs.writeFileSync(html, playerPage(exam, { lang }));
    return { file: html, left: [] };
  }
  const page = await examPage(exam, { lang });
  fs.writeFileSync(html, page);
  if (output === "web") return { file: html, left: [] };
  const pdf = path.join(dir, share.fileName(exam.name, "pdf"));
  await print(html, pdf, { footer: footerOf(lang) });
  fs.rmSync(html, { force: true });
  return { file: pdf, left: [] };
}

// The share service for links (src/link.js). The installed app only knows its one address. A run
// from the source folder has none unless it names one (ACED_LINK_HOST), so that a try or a test
// from the source never sends anything to the real service by itself.
const linkHost = () => (app.isPackaged ? link.HOST : process.env.ACED_LINK_HOST || "");

/** The ways of Aced's share window (ui/share.js). */
const WAYS = ["link", "airdrop", "messages", "mail", "copy", "save", "pdf", "web", "more"];

/**
 * Shares an exam, one way in one go: `options.way` (see WAYS), `options.materials` the ids of
 * the material that goes along with the Aced file. Resolves to what happened:
 * { link, expires }, { opened }, { missing } (that way is not set up on this Mac),
 * { copied }, { saved: name }, { shown } or { cancelled }; with `left` (see makeShare).
 */
handle("share:send", async (id, options) => {
  const way = WAYS.includes(options && options.way) ? options.way : null;
  if (!way) throw coded("unknown");
  const chosen = options.materials;
  if (way === "link") {
    if (!link.originOf(linkHost())) throw coded("linkOff");
    const { file, left } = await makeShare(id, "aced", chosen);
    const made = await link.make(fs.readFileSync(file), { host: linkHost(), fetch: net.fetch });
    fs.rmSync(path.dirname(file), { recursive: true, force: true });
    clipboard.writeText(made.url);
    return { link: made.url, expires: made.expires, left };
  }
  if (way === "save" || way === "pdf" || way === "web") {
    const { file, left } = await makeShare(id, way === "save" ? "aced" : way, chosen);
    // In Downloads, where a file someone gets usually is: the person may choose another place.
    const r = await dialog.showSaveDialog(win, { defaultPath: path.join(app.getPath("downloads"), path.basename(file)) });
    if (r.canceled || !r.filePath) return { cancelled: true };
    fs.copyFileSync(file, r.filePath);
    return { saved: path.basename(r.filePath), left };
  }
  // Handed to another app: the file has to outlive Aced (it may be pasted or sent later).
  const { file, left } = await makeShare(id, "aced", chosen, macShare.keptDir());
  if (way === "copy") {
    await macShare.copyFile(file);
    return { copied: true, left };
  }
  if (macShare.WAYS.includes(way)) {
    const de = store.settings().lang === "de";
    const name = store.exam(id).name;
    const r = await macShare.send(way, file, {
      subject: name,
      text: de ? `Mein Plan für «${name}», für Aced: Öffne die Datei in Aced (gratis für den Mac: ${brand.home}).` : `My plan for “${name}”, for Aced: open the file in Aced (free for the Mac: ${brand.home}).`,
    });
    return r.missing ? { missing: true } : { opened: true, left };
  }
  // "More…": macOS's own share menu, for everything else this Mac can send to.
  if (process.platform === "darwin" && ShareMenu) {
    new ShareMenu({ filePaths: [file] }).popup({ window: win });
    return { shown: true, left };
  }
  shell.showItemInFolder(file);
  return { shown: true, left };
});
handle("share:services", () => macShare.services());
// Whether this Aced makes links at all: without a share service the window shows no link.
handle("share:links", () => Boolean(link.originOf(linkHost())));
handle("share:copyText", (text) => {
  if (typeof text !== "string" || text.length > 2000) throw coded("unknown");
  clipboard.writeText(text);
});

// ------------------------------------------------ writing in the book

/** Only a book that one of the exams has: nothing else gets a file of ink. */
const knownBook = (hash) => typeof hash === "string" && /^[a-f0-9]{64}$/.test(hash) && store.references().hashes.has(hash);
handle("ink:load", (hash) => (knownBook(hash) ? ink.load(hash) : {}));
handle("ink:save", (hash, page, data) => {
  if (!knownBook(hash)) throw coded("unknown");
  ink.save(hash, page, data);
});

const today_ = () => planner.todayIso();

/**
 * Opens Aced files a friend sent: each becomes a new exam at 0%, with the material that came
 * along added the way any file is, and the books that did not come along waiting for the
 * person's own copy (found at once when this Mac already has the same file). Resolves to the
 * id of the last exam made, and the problems ([{ title, code, detail }]).
 */
async function importShared(paths, { signal } = {}) {
  const problems = [];
  let last = null;
  for (const file of paths) {
    try {
      // Opening it costs nothing: the text came along, and the AI reads only when asked to.
      last = await share.importExam(file, { store, files, lang: store.settings().lang, today: today_(), signal, already: askAlready });
      // The solutions that came along count as confirmed only once this Mac has checked them.
      store.change(last, (e) => engine.recheckLocal(e));
    } catch (err) {
      if (err.code === "cancelled") break;
      problems.push({ title: path.basename(file), code: err.code === "newer" ? "aceNewer" : err.code === "tooLarge" ? "tooLarge" : "aceDamaged", detail: err.detail || "" });
    }
  }
  return { id: last, problems };
}

// Files from the Finder that are not Aced files, for the exam on screen (see openFromFinder).
handle("files:handed", (token, id) => {
  const paths = handed.get(token);
  handed.delete(token);
  if (!paths || typeof id !== "string" || !store.exams().some((e) => e.id === id)) return null;
  return addFiles(id, paths);
});

/** The same shared file again: open the exam that came from it, or add another copy? */
async function askAlready(exam) {
  const de = store.settings().lang === "de";
  const r = await dialog.showMessageBox(win, {
    type: "question",
    message: de ? `„${exam.name}“ hast du schon.` : `You have “${exam.name}” already.`,
    detail: de ? "Diese geteilte Datei hast du schon einmal geöffnet." : "You opened this shared file before.",
    buttons: de ? ["Öffnen", "Weitere Kopie hinzufügen", "Abbrechen"] : ["Open it", "Add another copy", "Cancel"],
    defaultId: 0,
    cancelId: 2,
  });
  return ["open", "copy", "cancel"][r.response];
}

const fetching = new Set(); // links being fetched: the same link clicked twice is fetched once

/**
 * A link to a shared exam, from the page a link opens (see the "open-url" event). Only Aced's
 * own service is asked, whatever the link says; what comes back is unlocked and then goes the
 * way of every Aced file: the same checks, a new exam at 0%, no AI asked, and the question when
 * the same exam is here already.
 */
async function openLink(url) {
  const found = link.parse(url, linkHost());
  if (!found) return tell("opened", { id: null, exam: null, problems: [{ title: "", code: "linkDamaged", detail: "" }] });
  if (fetching.has(found.id)) return;
  fetching.add(found.id);
  tell("notice", "openingLink");
  let dir = null;
  try {
    const bytes = await link.fetchShared(found, { host: linkHost(), fetch: net.fetch });
    dir = share.tempDir();
    const file = path.join(dir, store.settings().lang === "de" ? "Geteilte Prüfung.aced" : "Shared exam.aced");
    fs.writeFileSync(file, bytes);
    await openShared([file]);
  } catch (err) {
    const code = ["linkGone", "linkDamaged", "linkOffline", "linkOff"].includes(err && err.code) ? err.code : "linkOffline";
    tell("opened", { id: null, exam: null, problems: [{ title: "", code, detail: "" }] });
  } finally {
    fetching.delete(found.id);
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
}

/** Aced files from the Finder or the menu: imported, and the window goes to the new exam. */
async function openShared(paths) {
  const { id, problems } = await importShared(paths.filter((p) => typeof p === "string"));
  tell("opened", { id, exam: id ? view(id) : null, problems });
}

async function chooseShared() {
  if (!win || win.isDestroyed()) return;
  const r = await dialog.showOpenDialog(win, { properties: ["openFile", "multiSelections"], filters: [{ name: "Aced", extensions: ["aced"] }, { name: "*", extensions: ["*"] }] });
  if (!r.canceled && r.filePaths.length) openShared(r.filePaths);
}

/**
 * The person's own copy of a book that a shared exam names: chosen in a dialog, or dropped
 * (`files` from a drop). It takes the book's place in the plan. The same file (same SHA-256)
 * fits at once; another one is compared by its pages and title, and called another edition when
 * they differ.
 */
handle("material:supply", async (id, materialId, paths) => {
  const exam = store.exam(id);
  const wanted = exam.materials.find((m) => m.id === materialId && m.missing);
  if (!wanted) throw coded("unknown");
  let file = Array.isArray(paths) && typeof paths[0] === "string" ? paths[0] : null;
  if (!file) {
    const r = await dialog.showOpenDialog(win, { properties: ["openFile"] });
    if (r.canceled || !r.filePaths.length) return { exam: view(id), problems: [] };
    file = r.filePaths[0];
  }
  return run(id, "read", async (signal, say) => {
    const supplied = await share.supplyBook(id, materialId, file, {
      store,
      files,
      lang: store.settings().lang,
      signal,
      onProgress: (done, total, phase, state) => say({ stage: "read", phase, state, title: wanted.title, done, total }),
    });
    const { edition, item, expect } = supplied;
    // With the person's own copy, the book's printed answers can be checked on this Mac.
    if (edition !== "other") store.change(id, (e) => engine.recheckLocal(e));
    readPictures(id);
    return { exam: view(id), problems: edition === "other" ? [{ title: item.title, code: "otherEdition", detail: `${item.pages}|${expect.pages}` }] : [] };
  });
});

// ------------------------------------------------ analysis

/** A model's price from OpenRouter's public list (fetched once, when an estimate needs it). */
async function openRouterPrice(model) {
  try {
    const p = (await ai.openRouterModels()).find((m) => m.id === model)?.pricing;
    return p ? [Number(p.prompt) * 1e6, Number(p.completion) * 1e6] : null;
  } catch {
    return null;
  }
}

/**
 * The text of every material of an exam is there: the AI has finished reading pictures (a
 * plan made meanwhile would use the weaker text read on this Mac), and a PDF whose text was
 * lost is read again from the library.
 */
async function ensureTexts(id, signal, say) {
  if (readings.has(id)) {
    say({ stage: "seeing" });
    await Promise.race([readings.get(id).catch(() => {}), new Promise((resolve) => signal.addEventListener("abort", resolve))]);
    if (signal.aborted) throw coded("cancelled");
  }
  for (const m of store.exam(id).materials) {
    await files.ensureText(m, (done, total, phase, state) => say({ stage: "read", phase, state, title: m.title, done, total }), signal);
  }
}

/** What a strategy was made from: the material, the exam's own numbers and the model. The same again gives the same strategy. */
function basisOf(exam) {
  const { provider, model } = ai.config();
  return files.sha(JSON.stringify([exam.materials.map((m) => (m.read === "ai" ? [m.hash, m.kind, "ai"] : [m.hash, m.kind])), exam.name, exam.date, exam.time, exam.scale, exam.target, exam.pace, provider, model]));
}

handle("analysis:estimate", async (id) => {
  await run(id, "read", (signal, say) => ensureTexts(id, signal, say));
  const exam = store.exam(id);
  const est = engine.estimate(exam);
  const status = await ai.status();
  const price = status.provider === "openrouter" ? await openRouterPrice(status.model) : status.price;
  // With Anthropic's own key the pages are written to its cache once and read from it for the formula sheet.
  const cached = status.provider === "anthropic" && price && price[2] !== undefined;
  const cost = (input) => (price ? (input * price[0] * (cached ? 1.25 : 1) + est.again * (cached ? price[2] : price[0]) + est.output * price[1]) / 1e6 : null);
  return {
    ...est,
    input: est.input + est.again,
    inputMax: est.inputMax + Math.round(est.again * (est.inputMax / Math.max(1, est.input))),
    provider: status.provider,
    model: status.model,
    ready: status.ready,
    // With Claude Code the person may have to sign in first: the panel says so before anything starts.
    claude: status.provider === "claudeCode" ? await claudeCode.status() : null,
    cost: cost(est.input),
    costMax: price ? cost(est.inputMax) * 1.6 : null,
    // Nothing has changed since the strategy was made: running it again would give the same one.
    unchanged: Boolean(exam.strategy && !exam.strategy.stale && exam.strategy.basis === basisOf(exam)),
    // Pages the AI is still reading: the plan waits for them.
    reading: exam.materials.filter((m) => (reading.get(id) || new Set()).has(m.id)).reduce((sum, m) => sum + m.pages, 0),
    ticked: exam.strategy ? exam.strategy.topics.flatMap((t) => t.steps).filter((step) => planner.tickOf(exam.done, step.id)).length : 0,
  };
});

/** Works out the strategy and, right after, the formula sheet. `again`: ask the model anew even though nothing changed. */
handle("analysis:run", (id, options) =>
  run(id, "strategy", async (signal, say) => {
    await ensureTexts(id, signal, say);
    const exam = store.exam(id);
    const daysLeft = Math.max(0, planner.diffDays(today(), exam.date));
    const days = Math.max(1, daysLeft);
    const minutesPerDay = exam.time.mode === "perDay" ? exam.time.minutes : Math.round(exam.time.minutes / days);
    const minutesTotal = exam.time.mode === "perDay" ? minutesPerDay * days : exam.time.minutes;
    say({ stage: "strategy" });
    // Exercises that are ticked off are named, so the new plan hands out others where the book has them.
    const strategy = await engine.analyze(exam, { today: today(), daysLeft, minutesTotal, minutesPerDay, solved: store.solved(exam) }, { onProgress: (p) => say(p), ...tracked(id, signal), fresh: Boolean(options && options.again) });
    strategy.basis = basisOf(exam);
    store.setStrategy(id, strategy);
    const progress = store.exam(id).previous || { kept: 0, lost: 0 };
    // A summary for every topic, to learn from instead of reading its pages, and the book's
    // exercises as tasks in the app.
    await summarise(id, signal, say);
    // 0.8: the learning path, the way the exam opens. If it fails, the plan still stands; the
    // person can build it from the exam screen.
    try {
      await buildCourse(id, signal, say);
    } catch (err) {
      if (err.code === "cancelled") throw err;
    }
    // The formula sheet belongs to the strategy. If it fails, the strategy still stands; the sheet is asked for again when it is opened.
    try {
      say({ stage: "formulas" });
      const formulas = await engine.writeFormulas(store.exam(id), tracked(id, signal));
      store.change(id, (e) => (e.formulas = formulas));
    } catch (err) {
      if (err.code === "cancelled") throw err;
    }
    return { exam: view(id), kept: progress.kept, lost: progress.lost };
  }),
);

/** Takes the last new strategy back: the plan before it, with its ticks, results and formula sheet. */
handle("strategy:undo", (id) => {
  if (runs.has(id)) throw coded("busy");
  return decorate(store.view(store.undoStrategy(id)));
});

/** Stops what is running for one exam (or everything, when no exam is named). */
handle("cancel", (id) => {
  for (const [controller, examId] of jobs) if (!id || examId === id) controller.abort();
});


// ------------------------------------------------ 0.8: the learning path

/** The person's whole time for this exam, in minutes (as the strategy counts it). */
function minutesTotalOf(exam) {
  const days = Math.max(1, planner.diffDays(today(), exam.date));
  return exam.time.mode === "perDay" ? exam.time.minutes * days : exam.time.minutes;
}

/** Writes the learning path (rounds, mock exam, cheat sheet) and keeps it; the one before (with its progress) can come back. */
async function buildCourse(id, signal, say) {
  const exam = store.exam(id);
  if (!exam.strategy) throw coded("noStrategy");
  const course = await engine.writeCourse(
    exam,
    { minutesTotal: minutesTotalOf(exam), today: today(), onRound: (done, total) => say({ stage: "course", done, total }) },
    tracked(id, signal),
  );
  store.change(id, (e) => {
    if (e.course) e.coursePrevious = { course: e.course, learn: e.learn || null, at: Date.now() };
    e.course = course;
    e.learn = null;
  });
  return course;
}

handle("course:build", (id) =>
  run(id, "course", async (signal, say) => {
    await ensureTexts(id, signal, say);
    say({ stage: "course", done: 0, total: 1 });
    await buildCourse(id, signal, say);
    return view(id);
  }),
);

/**
 * 0.8.1: a short explanation before every round of a learning path that has none yet (made by
 * 0.8.0), without building the course anew: one request per round. The steps, their progress
 * and the minutes stay as they are; only the rounds that got an explanation change.
 */
handle("course:intros", (id) =>
  run(id, "course", async (signal, say) => {
    const exam = store.exam(id);
    if (!exam || !exam.course) throw coded("unknown");
    await ensureTexts(id, signal, say);
    say({ stage: "intros", done: 0, total: exam.course.rounds.filter((r) => !r.intro).length || 1 });
    const intros = await engine.writeIntros(store.exam(id), exam.course, { onRound: (done, total) => say({ stage: "intros", done, total }) }, tracked(id, signal));
    store.change(id, (e) => {
      // the same course still (nothing else runs for this exam meanwhile, but never mix two courses)
      if (e.course && e.course.id === exam.course.id) e.course = courseModel.withIntros(e.course, intros);
    });
    return view(id);
  }),
);

/** The learning path before the last rebuild, with its progress, comes back. */
handle("course:undo", (id) => {
  if (runs.has(id)) throw coded("busy");
  store.change(id, (e) => {
    if (!e.coursePrevious) return;
    const now = { course: e.course, learn: e.learn || null, at: Date.now() };
    e.course = e.coursePrevious.course;
    e.learn = e.coursePrevious.learn;
    e.coursePrevious = now;
  });
  return view(id);
});

/** The person's progress on the learning path (sent by the window after every answer, checked here). */
handle("learn:save", (id, learn) => {
  const exam = store.exam(id);
  if (!exam || !exam.course) throw coded("unknown");
  if (JSON.stringify(learn || {}).length > 512 * 1024) throw coded("tooBig");
  const clean = courseModel.cleanLearn(learn, exam.course);
  store.change(id, (e) => (e.learn = clean));
  return true;
});

// ------------------------------------------------ formula sheet and helper

/** Topics that still need a summary, or tasks (a topic with exercises in the book), and the AI calls that costs. */
function learning(exam) {
  const topics = exam.strategy ? exam.strategy.topics : [];
  const summaries = topics.filter((t) => !t.summary).map((t) => t.id);
  const tasks = topics.filter((t) => t.tasks === undefined && t.steps.some((st) => st.kind === "solve")).map((t) => t.id);
  return { summaries, tasks, calls: summaries.length + tasks.length * 2 };
}

/**
 * Writes the summary of every topic that has none yet (one request per topic), then the tasks of
 * every topic that has none yet (two requests per topic: the exercises copied, then solved again
 * to check them). Each is kept as soon as it is there (a cancel keeps what is done). A topic whose
 * summary or tasks fail keeps its pages and the book; the others go on.
 */
async function summarise(id, signal, say) {
  const todo = learning(store.exam(id)).summaries;
  // An exam with progress (made before Aced 0.6) gets new steps: it shows no less than before
  // until the next tick, and a topic already begun counts its summary as read.
  const before = planner.buildPlan(store.exam(id), today());
  if (before && before.percent > 0 && todo.length) store.change(id, (e) => (e.floor = Math.max(e.floor || 0, before.percent)));
  let done = 0;
  for (const topicId of todo) {
    say({ stage: "summaries", done, total: todo.length });
    try {
      const summary = await engine.writeSummary(store.exam(id), topicId, tracked(id, signal));
      store.change(id, (e) => {
        const topic = e.strategy && e.strategy.topics.find((t) => t.id === topicId);
        if (!topic) return;
        topic.summary = { ...summary, made: today() };
        if (topic.steps.some((st) => planner.tickOf(e.done, st.id))) e.done[`${topic.id}/sum`] = { date: today(), minutes: 0, at: Date.now(), carried: true };
      });
    } catch (err) {
      if (err.code === "cancelled") throw err;
    }
    done++;
  }
  const exercises = learning(store.exam(id)).tasks;
  done = 0;
  for (const topicId of exercises) {
    say({ stage: "tasks", done, total: exercises.length });
    try {
      const list = await engine.writeTasks(store.exam(id), topicId, tracked(id, signal));
      store.change(id, (e) => {
        const topic = e.strategy && e.strategy.topics.find((t) => t.id === topicId);
        if (topic) topic.tasks = list;
      });
    } catch (err) {
      if (err.code === "cancelled") throw err;
    }
    done++;
  }
}

// ---- 0.7 (builder A): an exam from 0.6 gets the new structure when the person starts it.
/** Topics whose summary has no small steps yet, and topics whose exercises include ones answered in words. */
function learning07(exam) {
  const topics = exam.strategy ? exam.strategy.topics : [];
  const bites = topics.filter((t) => t.summary && !(t.summary.bites && t.summary.bites.length)).map((t) => t.id);
  // 0.7 fix: also topics with no exercises at all (a shared 0.6 exam often has none), once.
  const parts = topics.filter((t) => Array.isArray(t.tasks) && (t.tasks.some((x) => x.type === "paper") || (!t.tasks.length && !t.parts07 && t.steps.some((st) => st.kind === "solve")))).map((t) => t.id);
  return { bites, parts, calls: bites.length + parts.length * 2 };
}
handle("learn07", async (id) => {
  const exam = store.exam(id);
  if (!exam.strategy) throw coded("unknown");
  const todo = learning07(exam);
  if (!todo.calls) return view(id);
  await run(id, "summaries", async (signal, say) => {
    await ensureTexts(id, signal, say);
    let done = 0;
    for (const topicId of todo.bites) {
      say({ stage: "summaries", done: done++, total: todo.bites.length });
      try {
        const summary = await engine.writeSummary(store.exam(id), topicId, tracked(id, signal));
        // The new summary replaces the old one only when it has its small steps; progress stays.
        if (summary.bites.length)
          store.change(id, (e) => {
            const topic = e.strategy && e.strategy.topics.find((t) => t.id === topicId);
            if (topic) topic.summary = { ...summary, made: today() };
          });
      } catch (err) {
        if (err.code === "cancelled") throw err;
      }
    }
    done = 0;
    for (const topicId of todo.parts) {
      say({ stage: "tasks", done: done++, total: todo.parts.length });
      try {
        const list = await engine.writeTasks(store.exam(id), topicId, tracked(id, signal));
        // Results are kept by the task's id (its step and label): what was solved stays solved.
        store.change(id, (e) => {
          const topic = e.strategy && e.strategy.topics.find((t) => t.id === topicId);
          if (!topic) return;
          if (list.length) topic.tasks = list;
          topic.parts07 = true; // asked once: a topic whose book has no exercises is not offered again
        });
      } catch (err) {
        if (err.code === "cancelled") throw err;
      }
    }
  });
  return view(id);
});

/** Summaries for an exam that has none yet: one made before Aced 0.6, or a shared one. */
handle("summaries", async (id) => {
  const exam = store.exam(id);
  if (!exam.strategy) throw coded("unknown");
  if (learning(exam).calls) {
    await run(id, "summaries", async (signal, say) => {
      await ensureTexts(id, signal, say);
      await summarise(id, signal, say);
    });
  }
  return view(id);
});

handle("formulas", async (id) => {
  const exam = store.exam(id);
  if (!exam.strategy) throw coded("unknown");
  if (!exam.formulas) {
    const formulas = await run(id, "formulas", async (signal, say) => {
      await ensureTexts(id, signal, say);
      say({ stage: "formulas" });
      return engine.writeFormulas(exam, tracked(id, signal));
    });
    store.change(id, (e) => (e.formulas = formulas));
  }
  return view(id);
});

// A question to the helper is short and may run beside anything else: it is not a "run".
handle("help", async (id, question, context) => {
  const controller = new AbortController();
  jobs.set(controller, id);
  try {
    const exam = store.exam(id);
    if (!exam.strategy) throw coded("unknown");
    if (readings.has(id)) await readings.get(id).catch(() => {});
    for (const m of exam.materials) await files.ensureText(m, () => {}, controller.signal);
    const earlier = Array.isArray(context && context.earlier) ? context.earlier.filter((x) => x && typeof x.question === "string" && typeof x.answer === "string").slice(-3) : [];
    return await engine.help(exam, question, { earlier, now: String((context && context.now) || "").slice(0, 300) }, tracked(id, controller.signal));
  } finally {
    jobs.delete(controller);
  }
});

// ------------------------------------------------ plan

const taskOf = (exam, taskId) => planner.buildPlan(exam, today())?.stages.flatMap((stage) => stage.tasks).find((t) => t.id === taskId);

handle("task:done", (id, taskId) => {
  const task = taskOf(store.exam(id), taskId);
  // Questions are done by answering them, not by a tick.
  if (!task || task.kind === "quiz") throw coded("unknown");
  return decorate(
    store.view(
      store.change(id, (e) => {
        e.done[taskId] = { date: today(), minutes: task.minutes, at: Date.now() };
        delete e.floor; // from now on the percent is what is done
      }),
    ),
  );
});
handle("task:undo", (id, taskId) => {
  const task = taskOf(store.exam(id), taskId);
  if (!task || task.kind === "quiz") throw coded("unknown");
  return decorate(
    store.view(
      store.change(id, (e) => {
        delete e.done[taskId];
        delete e.floor;
      }),
    ),
  );
});

// ------------------------------------------------ the book's exercises as tasks in the app

/** A page as a picture (a data URL), for a task that needs the figure or table printed with it. */
const pagePictures = new Map(); // "hash:page" -> the picture, while the app runs
handle("page:picture", async (id, materialId, page) => {
  const m = store.exam(id).materials.find((x) => x.id === materialId && x.type === "pdf" && !x.missing);
  const n = Number(page);
  if (!m || !Number.isInteger(n) || n < 1 || n > m.pages || !fs.existsSync(files.pdfPath(m.hash))) throw coded("unknown");
  const key = m.hash + ":" + n;
  if (pagePictures.has(key)) return pagePictures.get(key);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aced-page-"));
  try {
    const [p] = await require("./src/convert").pagePictures(files.pdfPath(m.hash), dir, { longSide: 1400, first: n, last: n });
    if (!p) throw coded("unknown");
    const url = "data:image/jpeg;base64," + fs.readFileSync(path.isAbsolute(p.file) ? p.file : path.join(dir, p.file)).toString("base64");
    pagePictures.set(key, url);
    return url;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

/** "My result was right" for a task: the person's judgement counts, as in the final exam. */
handle("task:overrule", (id, taskId) => {
  if (typeof taskId !== "string") throw coded("unknown");
  let done = false;
  const exam = store.change(id, (e) => (done = tasks.overrule(e, taskId, today())));
  if (!done) throw coded("unknown");
  return decorate(store.view(exam));
});

/**
 * Checks the solutions that are not confirmed yet (those of a shared exam), with the AI: the
 * exercises solved a second time from their text alone. One request per topic.
 */
handle("tasks:confirm", async (id) => {
  const exam = store.exam(id);
  const topics = exam.strategy ? exam.strategy.topics.filter((t) => (t.tasks || []).some((x) => x.checked === "none" && x.type !== "paper")).map((t) => t.id) : [];
  if (topics.length) {
    await run(id, "confirm", async (signal, say) => {
      let done = 0;
      for (const topicId of topics) {
        say({ stage: "confirm", done, total: topics.length });
        const t = store.exam(id).strategy.topics.find((x) => x.id === topicId);
        const open = structuredClone((t.tasks || []).filter((x) => x.checked === "none" && x.type !== "paper"));
        await engine.confirmTasks(open, { exam: store.exam(id), ...tracked(id, signal) });
        store.change(id, (e) => {
          const topic = e.strategy.topics.find((x) => x.id === topicId);
          for (const x of open) {
            const at = (topic.tasks || []).findIndex((y) => y.id === x.id);
            if (at >= 0 && x.checked !== "none") topic.tasks[at].checked = x.checked;
          }
        });
        done++;
      }
    });
  }
  return view(id);
});

/** A typed result for a task: { right, exam }. Only the result is typed, never the working. */
handle("task:check", (id, taskId, typed) => {
  if (typeof taskId !== "string") throw coded("unknown");
  const value = Number.isInteger(typed) ? typed : String(typed ?? "").slice(0, 400);
  let out = null;
  const exam = store.change(id, (e) => (out = tasks.answer(e, taskId, value, today())));
  if (!out) throw coded("unknown");
  return { right: out.right, sure: out.sure, verdict: out.verdict, suggest: out.suggest || null, one: Boolean(out.one), exam: decorate(store.view(exam)) };
});

// ---- 0.7 (builder A): book exercises with sub-questions, one answer per part.
/** The typed parts of a task, cleaned: { key: text or a choice's position }. */
function typedParts(typed) {
  const out = {};
  if (!typed || typeof typed !== "object") return out;
  for (const [k, v] of Object.entries(typed).slice(0, 40)) {
    if (!/^[a-z0-9]{1,16}$/.test(k)) continue;
    out[k] = Number.isInteger(v) ? v : String(v ?? "").slice(0, 2000);
  }
  return out;
}
handle("task:parts", (id, taskId, typed, paper) => {
  if (typeof taskId !== "string") throw coded("unknown");
  let out = null;
  const exam = store.change(id, (e) => (out = tasks.answerParts(e, taskId, typedParts(typed), today(), { paper: paper === true })));
  if (!out) throw coded("unknown");
  return { ...out, exam: decorate(store.view(exam)) };
});
/** «stimmt» / «stimmt nicht» for one part, after comparing with its solution. */
handle("task:judge", (id, taskId, key, right) => {
  if (typeof taskId !== "string" || typeof key !== "string" || typeof right !== "boolean") throw coded("unknown");
  let out = null;
  const exam = store.change(id, (e) => (out = tasks.judgePart(e, taskId, key, right, today())));
  if (!out) throw coded("unknown");
  return { ...out, exam: decorate(store.view(exam)) };
});
/** The person's own AI marks the parts in words that the app could not judge, against their solution. */
handle("task:markParts", async (id, taskId, typed) => {
  if (typeof taskId !== "string") throw coded("unknown");
  const e0 = store.exam(id);
  const found = tasks.allTasks(e0).find((x) => x.task.id === taskId);
  if (!found || found.task.type !== "parts") throw coded("unknown");
  const given = typedParts(typed);
  const open = found.task.parts.filter((p) => p.kind !== "choice" && typeof given[tasks.partKey(p)] === "string" && given[tasks.partKey(p)].trim());
  if (!open.length) return { parts: {}, exam: decorate(store.view(e0)) };
  const questions = open.map((p) => ({ id: tasks.partKey(p), type: "text", prompt: [p.groupPrompt, p.prompt].filter(Boolean).join(" "), answer: p.solution || p.answer, points: 2 }));
  const marks = SAMPLE ? {} : await run(id, "marks", (signal) => engine.mark(questions, given, tracked(id, signal)));
  const out = {};
  const exam = store.change(id, (e) => {
    for (const q of questions) {
      const m = marks[q.id];
      if (!m) continue;
      // Full points: right. None: wrong. Partly: the person judges.
      if (m.points >= q.points) tasks.judgePart(e, taskId, q.id, true, today(), "ai");
      else if (m.points === 0) tasks.judgePart(e, taskId, q.id, false, today(), "ai");
      out[q.id] = { verdict: m.points >= q.points ? "right" : m.points === 0 ? "wrong" : "unsure", note: String(m.note || "").slice(0, 300) };
    }
  });
  return { parts: out, exam: decorate(store.view(exam)) };
});

/** 0.7: a quick answer in words, compared on this Mac (German or English): "right" or "unsure". */
handle("words:check", (typed, want) => {
  const w = want && typeof want === "object" ? want : {};
  const strs = (v) => (Array.isArray(v) ? v.slice(0, 8).filter((x) => typeof x === "string").map((x) => x.slice(0, 300)) : []);
  return require("./src/words").match(String(typed ?? "").slice(0, 400), { accept: strs(w.accept), keys: strs(w.keys) });
});

// ------------------------------------------------ the final exam, and questions on a topic

/** A question as it is asked: without its answer. */
const asked = ({ id, topicId, type, prompt, unit, choices, points }) => ({ id, topicId, type, prompt, unit: unit || "", choices: choices || [], points });
const topicTitle = (exam, topicId, set) => (exam.strategy.topics.find((t) => t.id === topicId) || {}).title || (set && set.titles && set.titles[topicId]) || "";

/** A set as the window gets it. The answers come along only once it has a result. */
function shown(exam, set) {
  if (set.v === 2) return shownExam(exam, set);
  return {
    key: set.key,
    final: set.final,
    title: set.final ? "" : topicTitle(exam, set.topicIds[0], set),
    questions: set.result ? set.questions : set.questions.map(asked),
    draft: set.draft || {},
    result: set.result || null,
    topics: Object.fromEntries([...new Set([...set.topicIds, ...Object.keys((set.result && set.result.topics) || {})])].map((t) => [t, topicTitle(exam, t, set)])),
    scale: exam.scale,
    target: exam.target,
  };
}

/**
 * Opens the final exam (`{ kind: "final" }`) or the questions of one step (`{ kind: "topic",
 * stepId }`): the one that is waiting to be answered, or a new one. `another`: write a new
 * final exam although the last one has a result.
 */
handle("set:open", async (id, what) => {
  const exam = store.exam(id);
  const strategy = exam.strategy;
  if (!strategy) throw coded("unknown");
  let request;
  let kind;
  if (what && what.kind === "final") {
    kind = "final";
    const last = store.latestSet(exam, kind);
    if (last && (!last.result || !what.another)) return shown(exam, last);
    const plan = planner.buildPlan(exam, today());
    const dropped = new Set(plan.dropped.map((d) => d.topicId));
    const topicIds = strategy.topics.filter((t) => !dropped.has(t.id)).map((t) => t.id);
    const variant = last ? last.variant + 1 : 0;
    request = { key: `final#${variant}`, final: true, topicIds, count: Math.max(6, Math.min(12, topicIds.length * 2)), variant, v: 2 };
  } else {
    const task = taskOf(exam, what && what.stepId);
    if (!task || task.kind !== "quiz") throw coded("unknown");
    kind = `topic:${task.id}`;
    const last = store.latestSet(exam, kind);
    if (last) return shown(exam, last);
    // Other questions than an earlier set on the same topic asked.
    const variant = Object.values(exam.sets).filter((x) => !x.final && x.topicIds[0] === task.topicId).length;
    request = { key: `${kind}#0`, topicIds: [task.topicId], count: task.step.questions || 4, variant, stepId: task.id };
  }
  if (SAMPLE) throw coded("sampleOnly");
  const set = await run(id, "questions", async (signal, say) => {
    await ensureTexts(id, signal, say);
    say({ stage: "questions" });
    if (request.v === 2) return writeFinal(exam, request, tracked(id, signal));
    return engine.writeQuestions(exam, request, tracked(id, signal));
  });
  const titles = Object.fromEntries(set.topicIds.map((t) => [t, topicTitle(exam, t)]));
  store.change(id, (e) => (e.sets[set.key] = { ...set, titles, variant: request.variant, stepId: request.stepId || null, createdOn: today(), draft: {}, result: null }));
  return shown(store.exam(id), store.exam(id).sets[set.key]);
});

/** What has been typed so far is kept, so leaving the exam loses nothing. */
handle("set:draft", (id, key, draft) => {
  store.change(id, (e) => {
    const set = e.sets[key];
    if (!set || set.result || !draft || typeof draft !== "object") return;
    if (set.v === 2) return void (set.draft = finalExam.cleanDraft(set.questions, draft));
    set.draft = Object.fromEntries(set.questions.map((q) => [q.id, draft[q.id]]).filter(([, v]) => (typeof v === "string" && v.length <= 4000) || Number.isInteger(v)));
  });
});

/** What goes back on the list for a topic that went badly: its theory again, and exercises not yet done. */
function againFor(exam, set, topicId, ratio) {
  const topic = exam.strategy.topics.find((t) => t.id === topicId);
  const id = `${topicId}/a${Date.now().toString(36)}`;
  const reads = topic.steps.filter((s) => s.kind === "read").map((s, i) => ({ ...s, id: `${id}/r${i}`, minutes: Math.max(3, Math.round(s.minutes / 2)) }));
  const spare = (set.spare && set.spare[topicId]) || [];
  const solves = spare.length
    ? spare.map((x, i) => ({ id: `${id}/s${i}`, kind: "solve", material: x.material, page: x.page, labels: x.labels, minutes: x.minutes, unconfirmed: [] }))
    : topic.steps.filter((s) => s.kind === "solve").map((s, i) => ({ ...s, id: `${id}/s${i}`, repeat: true }));
  const quiz = topic.steps.find((s) => s.kind === "quiz");
  // A topic whose book has no exercises is asked again with new questions.
  const steps = solves.length || !quiz ? [...reads, ...solves] : [...reads, { ...quiz, id: `${id}/q` }];
  return { id, topicId, from: set.key, score: ratio, steps };
}

/** What the marks of a set add up to: points, a grade, and the topics that went badly (under 60% of their points). */
function resultOf(exam, set, typed, marks, at = Date.now()) {
  const points = Object.values(marks).reduce((sum, m) => sum + m.points, 0);
  const max = Object.values(marks).reduce((sum, m) => sum + m.max, 0) || 1;
  const byTopic = {};
  for (const q of set.questions) {
    const t = byTopic[q.topicId] || { points: 0, max: 0 };
    byTopic[q.topicId] = { points: t.points + marks[q.id].points, max: t.max + marks[q.id].max };
  }
  const weak = Object.entries(byTopic).filter(([, t]) => t.max && t.points / t.max < 0.6).map(([topicId]) => topicId);
  return { date: today(), at, typed, marks, points, max, grade: planner.gradeFor(exam.scale, points / max), weak, topics: byTopic };
}

/** Writes a result into the exam: the record, the step it belongs to, and the list (weak topics come back, others leave it again). */
function settle(e, key, result) {
  const set = e.sets[key];
  const first = !set.result;
  set.result = result;
  set.draft = {};
  const entry = { date: result.date, at: result.at, final: Boolean(set.final), points: result.points, max: result.max, grade: result.grade };
  const at = e.results.findIndex((r) => r.at === result.at);
  if (at >= 0) e.results[at] = entry;
  else e.results.push(entry);
  if (first && set.stepId) e.done[set.stepId] = { date: today(), minutes: Math.max(5, set.questions.length * 2), at: Date.now() };
  delete e.floor;
  // A topic that is no longer weak (a mark was put right) leaves the list again, with its ticks.
  for (const a of e.again.filter((x) => x.from === key && !result.weak.includes(x.topicId))) for (const step of a.steps) delete e.done[step.id];
  e.again = e.again.filter((x) => x.from !== key || result.weak.includes(x.topicId));
  for (const topicId of result.weak) {
    if (!e.strategy.topics.some((t) => t.id === topicId) || e.again.some((a) => a.from === key && a.topicId === topicId)) continue;
    // At most twice per topic: after that it is the person's call, not the list's.
    if (e.again.filter((a) => a.topicId === topicId).length >= 2) continue;
    const again = againFor(e, set, topicId, result.topics[topicId].points / result.topics[topicId].max);
    if (again.steps.length) e.again.push(again);
  }
}

handle("set:submit", async (id, key, typed, options) => {
  const before = store.exam(id);
  const set = before.sets[key];
  if (!set || set.result || !typed || typeof typed !== "object") throw coded("unknown");
  // Kept first: if marking fails, what was typed is still there.
  if (set.v === 2) return submitFinal(id, key, typed, Boolean(options && options.self));
  store.change(id, (e) => (e.sets[key].draft = typed));
  const marks = SAMPLE ? require("./src/sample").marks(set, typed) : await run(id, "marks", (signal) => engine.mark(set.questions, typed, tracked(id, signal)));
  store.change(id, (e) => settle(e, key, resultOf(e, set, typed, marks)));
  const exam = store.exam(id);
  return { exam: decorate(store.view(exam)), set: shown(exam, exam.sets[key]) };
});

/** "My result was right": the person overrules a mark. The points, the grade and the list follow. */
handle("set:overrule", (id, key, questionId) => {
  const exam = store.exam(id);
  const set = exam.sets[key];
  const q = set && set.result && set.questions.find((x) => x.id === questionId);
  if (!q) throw coded("unknown");
  store.change(id, (e) => {
    const r = e.sets[key].result;
    const marks = { ...r.marks, [questionId]: { points: q.points, max: q.points, note: "", by: "you" } };
    settle(e, key, resultOf(e, e.sets[key], r.typed, marks, r.at));
  });
  const after = store.exam(id);
  return { exam: decorate(store.view(after)), set: shown(after, after.sets[key]) };
});

// ================================================================ 0.7 (builder B)
// ------------------------------------------------ the final exam, built like a real test

// The languages of generated content: the exam's own setting first (engine.contentLangs), else
// the objectives' term pairs, else what the whole material is written in. null: follow the material.
function languagesOf(exam) {
  if (["de", "en", "both"].includes(exam.contentLang)) return engine.contentLangs(exam);
  const g = engine.internals.gather(exam);
  const found = cardDeck.languages(g.objectives) || engine.contentLangs(exam, g);
  return found && found.length ? found : null;
}

/** A new attempt: the earlier attempts are named to the AI, so this one asks about other things. */
function writeFinal(exam, request, opts) {
  const earlier = Object.values(exam.sets).filter((x) => x.final && x.v === 2);
  return finalExam.write(exam, { ...request, earlier }, { engine, ai, SYSTEM: prompts.SYSTEM, languages: () => languagesOf(exam) }, opts);
}

/** A set of the new kind as the window gets it: without what is expected until it has a result. */
function shownExam(exam, set) {
  const points = set.questions.reduce((sum, q) => sum + q.points, 0);
  return {
    key: set.key,
    final: true,
    v: 2,
    title: "",
    attempt: (set.variant || 0) + 1,
    langs: set.langs || [],
    mix: finalExam.mixOf(set.questions),
    points,
    minutes: Math.max(10, Math.round((points * 1.6) / 5) * 5),
    questions: set.result ? set.questions : set.questions.map(finalExam.asked),
    draft: set.draft || {},
    result: set.result || null,
    topics: Object.fromEntries([...new Set([...set.topicIds, ...Object.keys((set.result && set.result.topics) || {})])].map((t) => [t, topicTitle(exam, t, set)])),
    scale: exam.scale,
    target: exam.target,
  };
}

/** Hands in an attempt: choices and numbers marked here, words by the AI (or by the person, offline). */
async function submitFinal(id, key, typed, self = false) {
  const set = store.exam(id).sets[key];
  const clean = finalExam.cleanDraft(set.questions, typed);
  store.change(id, (e) => (e.sets[key].draft = clean));
  const exam = store.exam(id);
  const ask = SAMPLE || self
    ? null
    : (req) => run(id, "marks", (signal) => ai.ask({ name: "marks", system: prompts.SYSTEM, maxTokens: 16000, effort: "medium", ...req }, tracked(id, signal)));
  const { marks } = await finalExam.mark(set.questions, clean, { ask, langs: set.langs || languagesOf(exam) });
  store.change(id, (e) => settle(e, key, resultOf(e, set, clean, marks)));
  const after = store.exam(id);
  return { exam: decorate(store.view(after)), set: shown(after, after.sets[key]) };
}

/** "Right" or "not right" for an answer the person compares themselves (offline, or the AI was unsure). */
handle("set:judge", (id, key, questionId, right) => {
  const exam = store.exam(id);
  const set = exam.sets[key];
  const q = set && set.result && set.questions.find((x) => x.id === questionId);
  if (!q || typeof right !== "boolean") throw coded("unknown");
  store.change(id, (e) => {
    const r = e.sets[key].result;
    const was = r.marks[questionId] || { points: 0, max: q.points };
    const mark = right ? { points: q.points, max: q.points, note: "", by: "you" } : { points: q.type === "truefalse" && was.points ? was.points : 0, max: q.points, note: was.note || "", by: "you" };
    settle(e, key, resultOf(e, e.sets[key], r.typed, { ...r.marks, [questionId]: mark }, r.at));
  });
  const after = store.exam(id);
  return { exam: decorate(store.view(after)), set: shown(after, after.sets[key]) };
});

// ------------------------------------------------ cards

/** The deck of an exam, made from the objectives on this Mac the first time it is asked for. */
function deckOf(id) {
  const exam = store.exam(id);
  if (exam.cards && exam.cards.deck && exam.cards.deck.length) return exam.cards;
  const deck = cardDeck.localDeck(engine.internals.gather(exam).objectives);
  return store.change(id, (e) => (e.cards = { deck, made: null, model: "", progress: (e.cards && e.cards.progress) || {}, round: null })).cards;
}

function cardsView(id) {
  const exam = store.exam(id);
  const c = deckOf(id);
  return {
    deck: c.deck,
    made: c.made,
    progress: c.progress || {},
    round: c.round ? cardDeck.cleanRound(c.round, new Set(c.deck.map((x) => x.id))) : null,
    langs: languagesOf(exam) || [],
    topics: exam.strategy ? exam.strategy.topics.map((t) => ({ id: t.id, title: t.title })) : [],
    materials: exam.materials.map((m) => ({ id: m.id, title: m.title, offset: m.offset || 0 })),
  };
}

handle("cards:get", (id) => cardsView(id));

/** The AI writes the explanations and the terms of the theory. The progress stays. */
handle("cards:write", async (id) => {
  if (SAMPLE) throw coded("sampleOnly");
  await run(id, "cards", async (signal, say) => {
    await ensureTexts(id, signal, say);
    say({ stage: "cards" });
    const deck = await cardDeck.writeCards(store.exam(id), { engine, ai, SYSTEM: prompts.SYSTEM }, tracked(id, signal));
    store.change(id, (e) => {
      const old = e.cards || {};
      const ids = new Set(deck.map((c) => c.id));
      e.cards = { deck, made: today(), model: ai.config().model || "", progress: Object.fromEntries(Object.entries(old.progress || {}).filter(([k]) => ids.has(k))), round: null };
    });
  });
  return cardsView(id);
});

/**
 * Learn: `{ start: topicId | null }` begins a round over the cards of a topic (null: all), the
 * ones that need it most first; `{ knew: true | false }` answers the card in front, and a missed
 * card comes back later in the same round. Returns { round, progress }.
 */
handle("cards:learn", (id, what) => {
  const c = deckOf(id);
  if (!what || typeof what !== "object") throw coded("unknown");
  store.change(id, (e) => {
    const deck = e.cards.deck;
    const progress = e.cards.progress || {};
    if ("start" in what) {
      const topic = typeof what.start === "string" ? what.start : null;
      const pick = deck.filter((x) => !topic || x.topicId === topic);
      e.cards.round = { ...cardDeck.startRound(cardDeck.order(pick.length ? pick : deck, progress).map((x) => x.id)), topic };
    } else if (typeof what.knew === "boolean" && e.cards.round && e.cards.round.queue.length) {
      const now = e.cards.round.queue[0].id;
      e.cards.progress = { ...progress, [now]: cardDeck.progressAfter(progress[now], what.knew, today()) };
      e.cards.round = { ...cardDeck.answerRound(e.cards.round, what.knew), topic: e.cards.round.topic };
    }
  });
  const after = store.exam(id).cards;
  return { round: after.round, progress: after.progress };
});

/** Type: the term typed for a card, in either language, small typos allowed. Returns { right, exact, term, progress }. */
handle("cards:check", (id, cardId, typed) => {
  const c = deckOf(id);
  const card = typeof cardId === "string" && c.deck.find((x) => x.id === cardId);
  if (!card || typeof typed !== "string") throw coded("unknown");
  // Without an explanation the card shows its second language: then only the first one is the answer.
  const terms = card.def || card.def2 ? [card.term, card.term2] : [card.term];
  const out = cardDeck.matchTerm(typed.slice(0, 300), terms);
  store.change(id, (e) => (e.cards.progress = { ...(e.cards.progress || {}), [card.id]: cardDeck.progressAfter((e.cards.progress || {})[card.id], out.right, today()) }));
  return { ...out, progress: store.exam(id).cards.progress };
});
