// The cards and the final exam of 0.7 in the app, in a hidden window, on an invented exam in
// German and English (sample mode: nothing is read from or written to real data, no AI):
//
//   node_modules/.bin/electron scripts/smoke-07b.js [<pictures folder> [light|dark]]
//
// - Cards: the "Cards" tab opens them; Learn: "again" brings a card back in the same round,
//   "know it" moves on, the round ends when all sit; Type: German or English with a typo is
//   right, a wrong term is not; Flip turns a card over. Progress is kept.
// - The final exam: every kind of question answered, handed in; choices, matching and numbers
//   are marked here; answers in words (no AI in sample mode) wait for "right" / "not right".
const { app, nativeTheme } = require("electron");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { SCALE, quiet, hideWindowsOf, capture, sleep } = require("./hidden");

const [outArg, theme = "light"] = process.argv.slice(2).filter((a) => !a.startsWith("--") && !a.endsWith("smoke-07b.js"));
const out = outArg ? path.resolve(outArg) : null;
process.env.ACED_SAMPLE = "1";
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "aced-smoke-07b-"));
app.setPath("userData", scratch);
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

const C = (term, term2, def, def2, ex, ex2, topicId, page) => ({ term, term2, def, def2, ex, ex2, topicId, page });
const DECK = [
  C("Regressrecht", "Right of recourse", "Der Versicherer zahlt den Schaden und fordert das Geld danach ganz oder teilweise vom Verursacher zurück, wenn dieser grobfahrlässig oder absichtlich gehandelt hat.", "The insurer pays the damage and then claims the money back from whoever caused it with gross negligence or on purpose.", "Ein Fahrer verursacht betrunken einen Unfall. Die Versicherung zahlt die Geschädigten und nimmt danach Regress auf ihn.", "A drunk driver causes an accident. The insurer pays the victims and then takes recourse against him.", "t2", 263),
  C("Privathaftpflichtversicherung", "Private liability insurance", "Sie bezahlt Schäden, die man anderen Personen oder an fremden Sachen verursacht.", "It pays for damage you cause to other people or their property.", "Dein Hund springt einen Velofahrer an, der stürzt.", "Your dog jumps at a cyclist, who falls.", "t2", 262),
  C("Motorfahrzeug-Haftpflichtversicherung", "Motor vehicle liability insurance", "Obligatorisch für jedes Auto: Sie bezahlt Schäden, die man mit dem Fahrzeug anderen zufügt.", "Compulsory for every car: it pays for damage the vehicle does to others.", "", "", "t2", 263),
  C("Bonus-Malus-System", "Bonus-malus system", "Wer keinen Schaden meldet, zahlt weniger Prämie; wer Schäden meldet, mehr.", "No claims lower the premium; claims raise it.", "", "", "t2", 263),
  C("Teilkaskoversicherung", "Partial motor vehicle insurance", "Sie bezahlt Schäden am eigenen Auto durch Hagel, Diebstahl, Glasbruch oder Tiere.", "It pays for damage to your own car from hail, theft, broken glass or animals.", "", "", "t2", 267),
  C("Vollkaskoversicherung", "Comprehensive motor vehicle insurance", "Sie zahlt Schäden am eigenen Fahrzeug nach einer selbst verschuldeten Kollision.", "It pays for damage to your own vehicle after a collision you caused.", "", "", "t2", 267),
  C("Franchise", "Deductible", "Der feste Betrag pro Jahr, den man bei der Krankenkasse selbst bezahlt, bevor sie zahlt.", "The fixed amount per year you pay yourself before the health insurer pays.", "", "", "t1", 261),
  C("Selbstbehalt", "Co-payment", "Der Anteil der Kosten, den man nach der Franchise noch selbst trägt (10 %).", "The share of the costs you still pay after the deductible (10 %).", "", "", "t1", 261),
];
const B = (main, other) => ({ main, other });

app.whenReady().then(async () => {
  const win = await window;
  win.setContentSize(1360 * SCALE, 860 * SCALE);
  nativeTheme.themeSource = theme;
  const errors = [];
  win.webContents.on("console-message", (e) => (e.level === "error" || e.level === 3) && errors.push(e.message));
  const js = (code) => win.webContents.executeJavaScript(code);
  const until = async (code, timeout = 20000) => {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      if (await js(code).catch(() => false)) return true;
      await sleep(120);
    }
    throw new Error("timeout: " + code);
  };
  const click = (sel) => js(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return false; el.click(); return true; })()`);
  const shot = async (name, full = false) => {
    if (!out) return;
    fs.mkdirSync(out, { recursive: true });
    await sleep(500);
    if (full) {
      const h = await js("Math.max(860, document.querySelector('.scroll').scrollHeight + 52)");
      win.setContentSize(1360 * SCALE, Math.min(h, 4000) * SCALE);
      await js("document.body.classList.add('shooting')");
      await sleep(600);
    }
    fs.writeFileSync(path.join(out, `${name}-${theme}.png`), await capture(win));
    if (full) win.setContentSize(1360 * SCALE, 860 * SCALE);
  };
  const store = require("../src/store");
  const cards = require("../src/cards");
  const ex = require("../src/exam");
  try {
    await until("!!window.__nav && document.fonts.status === 'loaded'");
    win.webContents.setZoomFactor(SCALE);

    // An invented exam in German and English, with a plan, a deck and a written final exam.
    const made = store.createExam({ name: "W&R: Versicherungen", date: new Date(Date.now() + 86400000).toISOString().slice(0, 10), time: { mode: "perDay", minutes: 60 }, scale: "ch", target: 5, pace: "thorough" });
    const topic = (id, title) => ({ id, title, share: 0.5, why: "", skipCost: "", objectives: [], order: 0, steps: [{ id: `${id}/q`, kind: "quiz", questions: 4, minutes: 8 }] });
    const deck = DECK.map((c) => ({ ...c, id: cards.cardId(c.term, c.term2), material: null, from: "objectives" }));
    const blank = { context: B("", ""), prompt: B("", ""), parts: [], pairs: [], extra: [], choices: [], correct: -1, truth: false, answer: B("", ""), value: 0, unit: "", tolerance: 0, solution: B("", ""), points: 1, confirmed: true, book: 0, page: 0, topic: 1 };
    const raw = {
      items: [
        { ...blank, kind: "case", context: B("Lea Brunner (22) wohnt mit ihrem Hund Balu in Uster. Beim Joggen springt Balu einen Velofahrer an. Der Mann stürzt, sein Velo ist kaputt. Am Abend platzt in Leas Küche ein Wasserschlauch: Ihr Sofa ist ruiniert.", "Lea Brunner (22) lives with her dog Balu in Uster. While jogging, Balu jumps at a cyclist. The man falls and his bike is broken. In the evening a water hose bursts in Lea's kitchen: her sofa is ruined."), parts: [
          { prompt: B("Welche Versicherung von Lea bezahlt das Velo? Begründen Sie kurz.", "Which of Lea's insurances pays for the bike? Give a short reason."), answer: B("Privathaftpflicht, weil Lea als Halterin für Balu haftet.", "Private liability, because Lea is liable for Balu as his owner."), points: 2, number: false, value: 0, unit: "" },
          { prompt: B("Welche Versicherung ersetzt Leas Sofa?", "Which insurance replaces Lea's sofa?"), answer: B("Hausratversicherung", "Household contents insurance"), points: 1, number: false, value: 0, unit: "" },
          { prompt: B("Das Sofa kostete neu CHF 2400. Wie viel zahlt die Versicherung bei voller Deckung?", "The sofa cost CHF 2400 new. How much does the insurer pay with full cover?"), answer: B("CHF 2400", "CHF 2400"), points: 1, number: true, value: 2400, unit: "CHF" },
        ] },
        { ...blank, kind: "match", prompt: B("Ordnen Sie jeder Leistung die passende Versicherung zu.", "Match each benefit with the right insurance."), pairs: [{ left: B("Hagelschaden am eigenen Auto", "Hail damage to your own car"), right: B("Teilkasko", "Partial cover") }, { left: B("Arztkosten nach einer Grippe", "Doctor's bill after the flu"), right: B("Krankenkasse", "Health insurer") }, { left: B("Taggeld nach einer Kündigung", "Daily allowance after losing a job"), right: B("ALV", "Unemployment insurance") }, { left: B("Schaden am fremden Auto", "Damage to someone else's car"), right: B("MF-Haftpflicht", "Motor liability") }], extra: [B("Gebäudeversicherung", "Building insurance")] },
        { ...blank, kind: "truefalse", prompt: B("Wer bei der Krankenkasse eine höhere Franchise wählt, bezahlt eine höhere Prämie.", "Choosing a higher deductible with the health insurer means a higher premium."), truth: false, answer: B("Je höher die Franchise, desto tiefer die Prämie.", "The higher the deductible, the lower the premium."), points: 2, topic: 0 },
        { ...blank, kind: "calc", prompt: B("Familie Keller hat ihren Hausrat mit CHF 90 000 versichert. Der Neuwert beträgt CHF 120 000. Ein Brand verursacht einen Schaden von CHF 24 000. Berechnen Sie die Entschädigung.", "The Keller family insured their household contents for CHF 90,000. The replacement value is CHF 120,000. A fire causes CHF 24,000 of damage. Calculate the compensation."), value: 18000, unit: "CHF", points: 3, answer: B("CHF 18 000", "CHF 18,000") },
        { ...blank, kind: "short", prompt: B("Wie heisst es, wenn die Versicherung bezahltes Geld vom Verursacher zurückfordert?", "What is it called when the insurer claims paid money back from whoever caused the damage?"), answer: B("Regress", "Recourse"), points: 1 },
        { ...blank, kind: "choice", prompt: B("Welche Versicherung müssen Hauseigentümer in den meisten Kantonen abschliessen?", "Which insurance must home owners take out in most cantons?"), choices: [B("Hausratversicherung", "Household contents"), B("Gebäudeversicherung", "Building insurance"), B("Privathaftpflicht", "Private liability"), B("Teilkasko", "Partial cover")], correct: 1 },
        { ...blank, kind: "truefalse", prompt: B("Die Vollkaskoversicherung bezahlt Schäden, die man mit dem eigenen Auto an fremden Autos verursacht.", "Comprehensive cover pays for damage you cause to other people's cars."), truth: false, answer: B("Das zahlt die Motorfahrzeug-Haftpflicht; die Vollkasko zahlt das eigene Auto.", "Motor liability pays for that; comprehensive cover pays for your own car."), points: 2 },
      ],
    };
    const topics = [topic("t1", "Krankenkasse und Unfall"), topic("t2", "Haftpflicht, Bonus-Malus und Regress")];
    const questions = ex.build(raw, { key: "final#1", topics });
    store.change(made.id, (e) => {
      e.strategy = { createdOn: "2026-11-29", model: "sample", approach: "", objectives: [], topics, shown: [] };
      e.cards = { deck, made: "2026-11-29", model: "sample", progress: {}, round: null };
      e.sets["final#1"] = { key: "final#1", final: true, v: 2, variant: 1, langs: ["de", "en"], topicIds: ["t1", "t2"], titles: {}, stepId: null, spare: {}, questions, createdOn: "2026-11-29", draft: {}, result: null };
    });
    // The window asks for the exams again when it gets the focus.
    await js("window.dispatchEvent(new Event('focus'))");
    await until("document.body.innerText.includes('Versicherungen')");

    // ---- cards: the tab, Learn
    await js(`window.__nav({ name: "exam", id: ${JSON.stringify(made.id)} })`);
    await until("!!document.querySelector('#toCards')").catch(async (e) => { console.log("errors:", errors.join(" | ")); console.log((await js("document.body.innerText")).slice(0, 600)); throw e; });
    await click("#toCards");
    await until("!!document.querySelector('.cards-page .card')");
    ok(await js("document.querySelector('#toCards').getAttribute('aria-pressed') === 'true'"), "the Cards tab is on");
    ok(await js("document.querySelector('.card .front-term').textContent.length > 0 && !!document.querySelector('.card .front-term2')"), "a card shows its term in both languages");
    const first = await js("document.querySelector('.card .front-term').textContent");
    await click("#flip");
    await until("!!document.querySelector('#again')");
    await click("#again");
    await until(`document.querySelector('.card .front-term') && document.querySelector('.card .front-term').textContent !== ${JSON.stringify(first)}`);
    ok(await js(`[...document.querySelectorAll('.chip.again')].some((c) => c.textContent === ${JSON.stringify(first)})`), "a missed card is marked to come back");
    for (let i = 0; i < 4; i++) {
      await click("#flip");
      await until("!!document.querySelector('#knowIt')");
      await click("#knowIt");
      await sleep(150);
    }
    await until("document.querySelectorAll('.chip.known').length === 4");
    ok(await js("/in a row|in Folge/.test(document.querySelector('.cards-top').textContent)"), "a streak shows after a few in a row");
    await click("#flip");
    await until("!!document.querySelector('#knowIt')");
    await shot("cards-learn");
    // to the end of the round: the missed card comes back
    for (let i = 0; i < 12; i++) {
      if (await js("!!document.querySelector('#newRound')")) break;
      if (!(await js("!!document.querySelector('#knowIt')"))) await click("#flip");
      await until("!!document.querySelector('#knowIt')");
      await click("#knowIt");
      await sleep(150);
    }
    ok(await js("!!document.querySelector('#newRound')"), "the round ends when every card sits");
    const kept = store.exam(made.id).cards.progress;
    ok(Object.keys(kept).length === DECK.length && kept[cards.cardId(DECK.find((c) => c.term === first).term, DECK.find((c) => c.term === first).term2)].wrong === 1, "progress is kept per card");

    // ---- Type: either language, typos count
    await click('[data-mode="type"]');
    await until("!!document.querySelector('#typeTerm')");
    const typeIn = async (text) => {
      await js(`(() => { const i = document.querySelector('#typeTerm'); i.value = ${JSON.stringify(text)}; i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
      await sleep(80);
      await click("#checkTerm");
      await until("!!document.querySelector('.typein .verdict')");
      return js("document.querySelector('.typein .verdict').className.includes('right')");
    };
    const defNow = () => js("document.querySelector('.card .back-def').textContent");
    const answerFor = async () => {
      const d = await defNow();
      return DECK.find((c) => c.def === d);
    };
    let c = await answerFor();
    ok(await typeIn(c.term2.toLowerCase()), "the English term is right");
    await click("#checkTerm");
    await until("!document.querySelector('.typein .verdict')");
    c = await answerFor();
    ok(await typeIn(c.term.slice(0, 3) + c.term.slice(4)), "the German term with a letter missing is right");
    await shot("cards-type");
    await click("#checkTerm");
    await until("!document.querySelector('.typein .verdict')");
    ok(!(await typeIn("Gebäudeversicherung")), "another term is not right");
    await click('[data-mode="flip"]');
    await until("!!document.querySelector('#nextCard')");
    await click(".card");
    await until("document.querySelector('.card').dataset.side === 'back'");
    ok(await js("!!document.querySelector('.card .back-def2')"), "Flip: the back shows the meaning in both languages");
    await shot("cards-flip-back");

    // ---- the final exam
    await js(`window.__nav({ name: "set", id: ${JSON.stringify(made.id)}, what: { kind: "final" } })`);
    await until("!!document.querySelector('.exam-wrap .rail')");
    ok(await js("document.querySelectorAll('.rail li').length === 7"), "the side list has every question");
    ok(await js("document.querySelectorAll('.question-card .second').length > 5"), "the questions are in German and English");
    const set = store.exam(made.id).sets["final#1"];
    const by = (kind) => set.questions.filter((q) => q.kind === kind);
    const typeArea = (sel, text) => js(`(() => { const i = document.querySelector(${JSON.stringify(sel)}); i.value = ${JSON.stringify(text)}; i.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
    const [a, b2, c3] = by("case");
    await typeArea(`[data-question="${a.id}"] textarea`, "Private liability, because Lea is responsible for her dog");
    await typeArea(`[data-question="${b2.id}"] textarea`, "Hausratversicherung");
    await typeArea(`[data-question="${c3.id}"] input`, "2'400");
    const m = by("match")[0];
    for (let k = 0; k < m.pairs.length; k++) await js(`(() => { const s = document.querySelectorAll('[data-question="${m.id}"] select')[${k}]; s.value = "${k === 3 ? (m.key[k] + 1) % m.options.length : m.key[k]}"; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    const [tf1] = by("truefalse");
    await click(`[data-question="${tf1.id}"] .tf button:nth-child(2)`);
    await typeArea(`[data-question="${tf1.id}"] .reason textarea`, "Je höher die Franchise, desto tiefer die Prämie.");
    const calc = by("calc")[0];
    await typeArea(`[data-question="${calc.id}"] .result-field input`, "18 000");
    await typeArea(`[data-question="${by("short")[0].id}"] textarea`, "Regres");
    await shot("exam", false);
    await shot("exam-full", true);
    await sleep(700); // the draft is kept after half a second
    ok(Object.keys(store.exam(made.id).sets["final#1"].draft).length >= 6, "what is typed is kept as a draft");
    await click("#handIn");
    await until("!!document.querySelector('#handIn') && /anyway|trotzdem/i.test(document.querySelector('#handIn').textContent)");
    await click("#handIn");
    await until("!!document.querySelector('.result-head')");
    const r = store.exam(made.id).sets["final#1"].result;
    ok(r.marks[b2.id].points === 1 && r.marks[c3.id].points === 1 && r.marks[calc.id].points === 3, "words that are the expected answer and numbers in Swiss notation are right here");
    ok(r.marks[m.id].points === 3 && r.marks[tf1.id].points === 2 && r.marks[by("short")[0].id].points === 1, "matching per pair, the expected reason, a typo in a short answer");
    ok(r.marks[a.id].open && r.marks[a.id].by === "self", "an answer in words without the AI waits for the person");
    ok(await js("!!document.querySelector('#openNote') && !!document.querySelector('[data-judge=yes]')"), "the result asks to compare");
    await shot("exam-result", true);
    const before = r.points;
    await click(`[data-question="${a.id}"] [data-judge=yes]`);
    await until(`!document.querySelector('[data-question="${a.id}"] [data-judge=yes]')`);
    const after = store.exam(made.id).sets["final#1"].result;
    ok(after.points === before + 2 && after.marks[a.id].by === "you" && !after.marks[a.id].open, "\"right\" gives the points");
    ok(!errors.length, "no errors in the window: " + errors.join(" | "));
  } catch (err) {
    failed++;
    console.log("FAIL", err.stack);
  }
  console.log(`${failed ? "FAIL" : "ok"} cards and exam in the app (0.7): ${passed} passed, ${failed} failed`);
  app.exit(failed ? 1 : 0);
});
