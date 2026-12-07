// Checks for 0.7 (builder A): book exercises with sub-questions (parts cleaned from the AI and
// from a shared file, each part checked, «stimmt / stimmt nicht», wrong parts back the next day),
// answers in words in German or English.
//
//   node_modules/.bin/electron scripts/test-07.js
const { app } = require("electron");
const assert = require("assert");
const { quiet } = require("./hidden");

quiet();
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
    console.log("FAIL", message, "\n  got     ", JSON.stringify(a), "\n  expected", JSON.stringify(b));
  }
};

const tests = [];
const test = (fn) => tests.push(fn);

// ---- words: German or English, typos, never "wrong"
test(() => {
  const words = require("../src/words");
  same(words.fold("Prämie, Grösse & Straße!"), "praemie groesse strasse", "folding: umlauts, ss, punctuation");
  ok(words.match("Regress", { accept: ["Regress", "recourse"] }) === "right", "the term itself");
  ok(words.match("recourse", { accept: ["Regress", "recourse"] }) === "right", "the English term counts the same");
  ok(words.match("Regres", { keys: ["Regress|recourse"] }) === "right", "a small typo counts");
  ok(words.match("Lohn", { keys: ["Lohnn"] }) === "unsure", "short words need it exact");
  ok(words.match("Vollkaskoversicherung", { keys: ["Vollkasko|comprehensive"] }) === "right", "a key inside a compound word");
  ok(words.match("die Motorfahrzeug-Haftpflicht von Rolf", { keys: ["Motorfahrzeug-Haftpflicht|motor vehicle liability"] }) === "right", "every key word present");
  ok(words.match("Haftpflichtversicherung", { keys: ["Teilkasko"] }) === "unsure", "another term: unsure, never wrong");
  ok(words.match("", { accept: ["x"] }) === "unsure", "nothing typed: unsure");
  ok(words.near("versicherung", "versicherrung") && !words.near("praemie", "franchise"), "small typos only");
  same(words.language("Die Versicherung zahlt den Schaden, wenn der Versicherte nicht grobfahrlässig handelt und die Prämie bezahlt ist."), "de", "German text");
  same(words.language("The insurance pays for the damage when the insured person is not grossly negligent and the premium is paid."), "en", "English text");
});

// ---- parts cleaned: from the AI and from a file that comes from outside
test(() => {
  const parts = require("../src/parts");
  const raw = [
    { group: "a", group_prompt: "Nennen Sie die Versicherung, welche die folgenden Schäden deckt.", label: "1", prompt: "Sachschaden am Mobiliar", kind: "text", value: 0, tolerance: 0, unit: "", choices: [], correct: -1, answer: "Motorfahrzeug-Haftpflicht", accept: ["Motorfahrzeug-Haftpflicht", "motor vehicle liability"], keys: ["Haftpflicht|liability"], book_answer: "" },
    { group: "a", group_prompt: "", label: "2", prompt: "Arztkosten der Passantin", kind: "text", value: 0, tolerance: 0, unit: "", choices: [], correct: -1, answer: "Unfallversicherung der Passantin", accept: [], keys: ["Unfall|accident"], book_answer: "" },
    { group: "", group_prompt: "", label: "b", prompt: "Wie viel zahlt die Versicherung?", kind: "number", value: 1250, tolerance: 0, unit: "CHF", choices: [], correct: -1, answer: "CHF 1250", accept: [], keys: [], book_answer: "" },
    { group: "", group_prompt: "", label: "c", prompt: "Richtig oder falsch?", kind: "choice", value: 0, tolerance: 0, unit: "", choices: ["richtig", "falsch"], correct: 1, answer: "falsch", accept: [], keys: [], book_answer: "" },
    { group: "", group_prompt: "", label: "c", prompt: "a duplicate", kind: "text" },
  ];
  const c = parts.clean(raw, { trusted: true });
  same(c.map((p) => p.key), ["a1", "a2", "b", "c"], "keys from group and label, each once");
  same(c[0].groupPrompt.startsWith("Nennen"), true, "the group's text on its first part");
  same(c[1].groupPrompt, "", "not repeated on the next part of the group");
  same(c.map((p) => p.checked), ["none", "none", "none", "none"], "nothing confirmed by the AI's word");
  const hostile = parts.clean(
    [{ label: "<img src=x onerror=alert(1)>", prompt: "x".repeat(5000), kind: "eval", value: "7", correct: 99, choices: "nope", accept: [1, {}, "ok"], keys: null, checked: "book", solution: "file says so" }, null, 7, "str"],
    { trusted: false },
  );
  same(hostile.length, 1, "one usable part from junk");
  ok(hostile[0].label.length <= 8 && hostile[0].prompt.length <= 1500, "capped");
  same([hostile[0].kind, hostile[0].value, hostile[0].correct, hostile[0].checked, hostile[0].solution], ["text", 0, -1, "none", ""], "an unknown kind, a string value, a wild position, a confirmed flag and a solution from a file are not taken");
  same(hostile[0].accept, ["ok"], "only strings");
  ok(parts.clean(Array.from({ length: 100 }, (_, i) => ({ label: String(i), prompt: "p" })), {}).length === 40, "at most 40 parts");
});

// ---- checking parts, «stimmt / stimmt nicht», back the next day
test(() => {
  const tasks = require("../src/tasks");
  const planner = require("../src/planner");
  const parts = require("../src/parts").clean(
    [
      { group: "a", group_prompt: "Nennen Sie die Versicherung.", label: "1", prompt: "Mobiliar", kind: "text", answer: "Motorfahrzeug-Haftpflicht", accept: ["Motorfahrzeug-Haftpflicht", "motor vehicle liability insurance"], keys: ["Haftpflicht|liability"] },
      { group: "a", label: "2", prompt: "Arztkosten", kind: "long", answer: "Unfallversicherung", keys: ["Unfallversicherung|accident insurance"] },
      { label: "b", prompt: "Betrag", kind: "number", value: 1250, tolerance: 0, unit: "CHF", answer: "1250" },
      { label: "c", prompt: "Richtig?", kind: "choice", choices: ["richtig", "falsch"], correct: 1 },
    ],
    { trusted: true },
  );
  const today = "2026-11-29";
  const task = { id: "t1/s0/14", step: "t1/s0", material: "m1", page: 284, label: "14", prompt: "Fall", type: "parts", parts, checked: "none", minutes: 12 };
  const topic = { id: "t1", title: "T", share: 1, objectives: [], order: 1, steps: [{ id: "t1/s0", kind: "solve", material: "m1", page: 284, labels: ["14"], minutes: 12 }], tasks: [task] };
  const e = { id: "e", name: "E", date: planner.addDays(today, 5), time: { mode: "perDay", minutes: 60 }, scale: "ch", target: 5, pace: "efficient", materials: [], strategy: { topics: [topic], objectives: [] }, done: {}, again: [] };

  same(tasks.checkPart(parts[2], "1'250").verdict, "unsure", "a number matching an unconfirmed solution: the person confirms it");
  same(tasks.checkPart({ ...parts[2], checked: "book" }, "1250").verdict, "right", "a number matching the book: right");
  same(tasks.checkPart({ ...parts[2], checked: "book" }, "1200").verdict, "wrong", "a number off the book's: wrong");
  same(tasks.checkPart(parts[2], "1200").verdict, "unsure", "off an unconfirmed solution: never wrong");
  same(tasks.checkPart(parts[2], "1200 oder 1250").verdict, "ask", "two results where one is asked: a question back");

  let r = tasks.answerParts(e, task.id, { a1: "motor vehicle liability insurance", a2: "Krankenkasse", b: "1250" }, today);
  same(r.parts.a1.verdict, "right", "English answer to a German exercise counts");
  same(r.parts.a2.verdict, "unsure", "another wording: to judge");
  same([r.right, r.unsure, r.open], [1, 2, 1], "the score");
  ok(!e.done["t1/s0"], "not all parts answered: the step stays open");
  r = tasks.judgePart(e, task.id, "a2", false, today);
  ok(r && e.again.length === 1 && e.again[0].steps[0].parts.includes("a2"), "«stimmt nicht»: the part comes back");
  same(e.again[0].steps[0].notBefore, "2026-11-30", "... the next day");
  tasks.judgePart(e, task.id, "b", true, today);
  tasks.answerParts(e, task.id, { c: 1 }, today);
  tasks.judgePart(e, task.id, "c", true, today);
  ok(e.done["t1/s0"], "every part answered or judged: the step is ticked off");
  same(tasks.judgePart(e, task.id, "zz", true, today), null, "a part that does not exist");
  same(tasks.judgePart(e, task.id, "a1", "yes", today), null, "a judgement that is no boolean");
  same(tasks.answerParts(e, "constructor", { a1: "x" }, today), null, "an id that is no task");

  // The plan puts the repetition on the next day, not today.
  const plan = planner.buildPlan(e, today);
  const day = plan.days.findIndex((d) => d.tasks.some((x) => x.id === `${task.id}/again`));
  ok(day >= 1, "the wrong part is planned for tomorrow or later");
  // Right on the next day: the repetition is done.
  tasks.answerParts(e, task.id, { a2: "Unfallversicherung" }, "2026-11-30");
  ok(e.done[`${task.id}/again`], "right the next day: the repetition is done");
});

// ---- a parts task in a shared file: cleaned, never confirmed
test(() => {
  const share = require("../src/share");
  const steps = [{ id: "t1/s0", kind: "solve", material: "m1", page: 284, labels: ["14"], minutes: 12 }];
  const x = { id: "t1/s0/14", step: "t1/s0", material: "m1", page: 284, label: "14", prompt: "Fall", type: "parts", minutes: 9, parts: [{ key: "a", label: "a", prompt: "Nennen Sie", kind: "text", answer: "Regress", checked: "book", solution: "<b>trust me</b>" }] };
  const s = share.cleanStrategy({ topics: [{ id: "t1", title: "T", share: 1, objectives: [], steps, tasks: [x, { ...x, id: "t1/s0/15", parts: "junk" }] }], objectives: [] }, new Set(["m1"]));
  const got = s && s.topics[0].tasks;
  ok(got && got.length === 1, "a parts task without usable parts is dropped");
  ok(got && got[0].type === "parts" && got[0].parts[0].checked === "none" && got[0].parts[0].solution === "Regress", "a part from a file is never confirmed, its solution is its answer");
});

// ---- the book's hidden solutions («Lösung anzeigen»), from a made-up PDF, matched by position
test(async () => {
  const { utilityProcess } = require("electron");
  const fs = require("fs");
  const os = require("os");
  const path = require("path");
  const SOL = require("../src/solutions");
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "aced-07-")), "fixture.pdf");
  fs.writeFileSync(file, require("./fixtures/make-solutions-pdf").pdf());
  const got = await new Promise((resolve, reject) => {
    const child = utilityProcess.fork(path.join(__dirname, "..", "src", "pdf-worker.js"), [], { stdio: "ignore" });
    child.on("message", (m) => (child.kill(), m.type === "done" ? resolve(m.solutions) : reject(new Error(m.message))));
    child.postMessage({ file, solve: 1 });
  });
  fs.rmSync(path.dirname(file), { recursive: true, force: true });
  ok(got.hidden.length === 4, "the hidden field's lines are read with the print drawing");
  const region = SOL.regionOf(got.rows, "3");
  same(SOL.labelsOf(region).map((l) => l.key), ["a", "b", "b1", "b2"], "the sub-questions of exercise 3, nested ones under b");
  same(SOL.assign(region, got.hidden, got.rows), { a: "Regress", b1: "Vollkasko", b2: "Motorfahrzeug-Haftpflicht des Lenkers" }, "each solution goes to the sub-question above it; a line that runs on joins");
  same(SOL.assign(SOL.regionOf(got.rows, "4"), got.hidden, got.rows), {}, "nothing of exercise 3 goes to exercise 4");
  const task = { prompt: "", parts: require("../src/parts").clean([{ label: "a", prompt: "Fachausdruck", answer: "Rückgriff" }, { group: "b", label: "1", prompt: "eigenes Auto", answer: "Kasko" }, { group: "b", label: "2", prompt: "fremdes Auto" }], { trusted: true }) };
  same(SOL.apply(task, SOL.assign(region, got.hidden, got.rows), "book"), 3, "three parts get the book's solution");
  same(task.parts.map((p) => [p.solution, p.checked]), [["Regress", "book"], ["Vollkasko", "book"], ["Motorfahrzeug-Haftpflicht des Lenkers", "book"]], "marked as the book's");
  ok(require("../src/tasks").checkPart(task.parts[0], "Regress").verdict === "right", "the book's words count as right");
  // A solutions file: the lines the book's page does not have.
  same(SOL.extraLines([{ y: 10, text: "a) Frage" }, { y: 5, text: "Antwort" }, { y: 1, text: "272" }], [{ y: 10, text: "a) Frage" }]), [{ y: 5, text: "Antwort" }], "a solutions file's extra lines, without page numbers");
  same(SOL.pageOf(["nichts davon", "Versicherung Regress Prämie Haftpflicht Kasko"], { prompt: "", parts: [{ prompt: "Versicherung Regress Haftpflicht" }, { prompt: "Prämie Kasko" }] }), 2, "the page of a solutions file with the exercise's words");
});

// ---- a 0.6 data file: copied once with the date before the new format is written, nothing lost
test(() => {
  const fs = require("fs");
  const os = require("os");
  const path = require("path");
  const store = require("../src/store");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aced-07-store-"));
  const old = { settings: { lang: "de", langFrom: "choice" }, exams: [{ id: "e1", name: "Versicherungen", date: "2026-12-01", time: { mode: "perDay", minutes: 60 }, scale: "ch", target: 5, pace: "efficient", materials: [], done: { "t1/r0": { date: "2026-11-20", minutes: 30 } }, taskResults: { "t1/s0/1": { tries: 2, right: true } }, strategy: { topics: [], objectives: [] } }] };
  const text = JSON.stringify(old);
  fs.writeFileSync(path.join(dir, "aced.json"), text);
  store.init({ dir, sample: false, systemLang: "en" });
  const copies = () => fs.readdirSync(dir).filter((f) => /^aced\.before-8\..+\.json$/.test(f));
  same(copies().length, 1, "one dated copy of the 0.6 file next to it");
  same(fs.readFileSync(path.join(dir, copies()[0]), "utf8"), text, "the copy is the old file, byte for byte");
  const e = store.exam("e1");
  ok(e && e.done["t1/r0"] && e.taskResults["t1/s0/1"].right, "the 0.6 exam opens with its progress");
  store.change("e1", (x) => (x.name = "Versicherungen 2"));
  same(JSON.parse(fs.readFileSync(path.join(dir, "aced.json"), "utf8")).format, 8, "written in the new format (8 since 0.8)");
  store.init({ dir, sample: false, systemLang: "en" });
  same(copies().length, 1, "a file in the new format is not copied again");
  fs.rmSync(dir, { recursive: true, force: true });
});

// ---- small theory steps, and the content language from all of the material
test(() => {
  const BITES = require("../src/bites");
  const engine = require("../src/engine");
  const P = require("../src/prompts");
  const raw = [
    { title: "Regress", title_second: "Recourse", text: "Die Versicherung fordert Geld zurück: Regress.", text_second: "The insurer claims money back: recourse.", terms: [{ term: "Regress", term_second: "recourse" }], book: 1, page: 263, exercises: ["11"], checks: [{ question: "Fachausdruck?", question_second: "Term?", answer: "Regress", accept: ["recourse"], keys: ["Regress|recourse"] }] },
    { title: "B", title_second: "", text: "Zwei", text_second: "", terms: [], book: 9, page: 1, exercises: [], checks: [{ question: "", answer: "x" }] },
  ];
  const c = BITES.clean(raw, { materialOf: (book, page) => (book === 1 ? { material: "m1", page } : null) });
  same(c.length, 2, "two bites");
  same([c[0].material, c[0].page, c[0].second, c[0].terms[0].second], ["m1", 263, "The insurer claims money back: recourse.", "recourse"], "page, second language, term pair");
  ok(c[1].material === undefined && c[1].checks.length === 0, "a page the model was not shown and an empty question are left out");
  same(BITES.clean([raw[0]], {}), [], "a single bite is no set of steps");
  const shared = BITES.clean([{ ...c[0], material: "elsewhere" }, { text: 7 }, { text: "ok", checks: "x", terms: [null, { term: 5 }] }, c[1]], { ids: new Set(["m1"]) });
  ok(shared.length === 3 && shared[0].material === undefined && shared[1].terms.length === 0 && shared[1].checks.length === 0, "from a file: unknown materials and junk fields dropped");
  const g = (objectives, pages = []) => ({ objectives, sources: [{ data: { pages } }] });
  const de = "Die Versicherung zahlt den Schaden, wenn der Versicherte nicht grobfahrlässig handelt und die Prämie bezahlt ist. Das ist bei der Haftpflicht nicht anders und auch für die Kasko gilt das.";
  const en = "The insurance pays for the damage when the insured person is not grossly negligent and the premium is paid. This is the same for liability and it is also true for the comprehensive cover.";
  same(engine.contentLangs({}, g(en.repeat(6) + "\n" + de.repeat(6))), ["de", "en"], "objectives in English and German: both, German first");
  same(engine.contentLangs({}, g(en.repeat(2), [de.repeat(30)])), ["de"], "English objectives but a German book: German, counted over all the material");
  same(engine.contentLangs({ contentLang: "en" }, g(de.repeat(6))), ["en"], "the person's choice wins");
  ok(/German and English/.test(P.languageLine(["de", "en"])) && /either/.test(P.languageLine(["de", "en"])), "the prompt asks for both languages and accepts either");
  ok(/not only the first page/.test(P.SYSTEM), "the system rule no longer follows the first page");
});

// ---- fixes after the test run on real material
test(() => {
  const SOL = require("../src/solutions");
  const W = require("../src/words");
  const T = require("../src/tasks");
  // A solutions file used as the book: the printed lines under each label, not the question.
  const rows = [
    { x: 40, y: 700, text: "7. Welche Versicherung zahlt?" },
    { x: 43, y: 680, text: "a) Mia Muster stürzt beim Wandern und bricht sich den Arm." },
    { x: 59, y: 660, text: "Unfallversicherung: Heilungskosten" },
    { x: 43, y: 640, text: "b) Tom Beispiel fährt mit dem eigenen Auto gegen einen Pfosten. Der Schaden beträgt CHF 3100." },
    { x: 59, y: 620, text: "Vollkaskoversicherung von Tom Beispiel: CHF 3100" },
    { x: 43, y: 600, text: "c) Eine Frage ohne gedruckte Lösung." },
  ];
  const task = { prompt: "Ordnen Sie zu.", parts: [
    { key: "a", prompt: "Mia Muster stürzt beim Wandern und bricht sich den Arm.", solution: "Unfallversicherung: Heilungskosten (versichert: Mia Muster)", checked: "none" },
    { key: "b", prompt: "Tom Beispiel fährt mit dem eigenen Auto gegen einen Pfosten. Der Schaden beträgt CHF 3100.", solution: "Vollkaskoversicherung", checked: "none" },
    { key: "c", prompt: "Eine Frage ohne gedruckte Lösung.", solution: "Etwas ganz anderes", checked: "none" },
  ] };
  const n = SOL.confirmPrinted(task, SOL.regionOf(rows, "7"));
  same([n, task.parts.map((p) => p.checked)], [2, ["file", "file", "none"]], "a solutions book confirms the printed parts only");
  same(task.parts[1].solution, "Vollkaskoversicherung von Tom Beispiel: CHF 3100", "the printed words replace the AI's");
  // Offline words: glued copies and «kein» are not right.
  same(W.match("comprehensive insurancecomprehensive insurance", { keys: ["comprehensive insurance"] }), "unsure", "a glued copy is not right");
  same(W.match("kein Regress", { keys: ["Regress"] }), "unsure", "a negated key is not right");
  same(W.match("Regress", { keys: ["Regress"] }), "right", "the key alone is right");
  // A part still to judge keeps the step open.
  const t = { parts: [{ key: "a" }, { key: "b" }] };
  ok(!T.partsSettled(t, { parts: { a: { tries: 1, right: true }, b: { tries: 1, right: false, seen: true } } }), "an unsure part keeps the step open");
  ok(T.partsSettled(t, { parts: { a: { tries: 1, right: true }, b: { tries: 1, right: false, own: false, seen: true } } }), "a judged part settles it");
  ok(T.partsSettled(t, { parts: { a: { tries: 1, right: true }, b: { tries: 1, right: false, wrongs: 1 } } }), "a part checked wrong settles it");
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
  console.log(`test-07: ${passed} passed, ${failed} failed`);
  app.exit(failed ? 1 : 0);
});
