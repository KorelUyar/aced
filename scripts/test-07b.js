// Checks for the cards and the final exam of 0.7: the term lists of learning objectives in two
// languages, typed terms with small typos in German or English, the Learn round (missed cards
// come back until all sit), the exam's mix of question types, marking in both languages (on this
// Mac, by the AI, and by the person when the AI is unsure or offline), drafts, and shared files.
//
//   node_modules/.bin/electron scripts/test-07b.js
const { app } = require("electron");
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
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

// Invented learning objectives, laid out the way a school prints them: English page, then German.
const OBJECTIVES = `Insurance
Theory: Chapter 2
Technical Terms:
• Risk
• Principle of solidarity
• Deductible
• Accident insurance (occupational and
non-occupational)
• Private liability insurance
• Right of recourse
• Partial / comprehensive motor vehicle
insurance
• Household contents insurance
Learning Objectives:
You can:
• explain how deductibles work.
Versicherungen
Theorie: Kapitel 2
Begriffe:
• Risiko
• Solidaritätsprinzip
• Franchise
• Unfallversicherung (BU und NBU)
• Privathaftpflichtversicherung
• Regressrecht
• Motorfahrzeug-Teil-/Vollkaskoversicherung
• Mobiliar-/Hausratversicherung
Lernziele:
Sie können:
• die Funktionsweise von Franchisen erläutern.`;

app.whenReady().then(async () => {
  const started = Date.now();
  try {
    const cards = require("../src/cards");
    const ex = require("../src/exam");

    // ---- the term lists: paired by position, wrapped lines joined
    const pairs = cards.termPairs(OBJECTIVES);
    same(pairs.length, 8, "eight term pairs");
    same(pairs[3], { de: "Unfallversicherung (BU und NBU)", en: "Accident insurance (occupational and non-occupational)" }, "a wrapped line is joined to its term");
    same(pairs[6], { de: "Motorfahrzeug-Teil-/Vollkaskoversicherung", en: "Partial / comprehensive motor vehicle insurance" }, "pairs keep their order");
    same(cards.languages(OBJECTIVES), ["de", "en"], "objectives in German and English: both languages");
    same(cards.languages("Sie können die Funktionsweise der Versicherung und der Franchise erläutern, die bei einer Krankenkasse gilt, und für eine Situation einen Vorschlag machen."), ["de"], "German objectives: German");
    same(cards.termPairs("Glossary:\n- Risk – Risiko\n- Premium – Prämie\nOther:"), [{ en: "Risk", de: "Risiko" }, { en: "Premium", de: "Prämie" }], "a single list of pairs");
    const deck = cards.localDeck(OBJECTIVES);
    same([deck[0].term, deck[0].term2], ["Risiko", "Risk"], "German first, English second");
    ok(deck.every((c) => /^c[0-9a-f]{10}$/.test(c.id)) && new Set(deck.map((c) => c.id)).size === deck.length, "every card has its own stable id");
    same(cards.localDeck(OBJECTIVES)[2].id, deck[2].id, "the same objectives give the same ids");

    // ---- typed terms: either language, small typos, the parts of a "/"
    const terms = (de) => {
      const c = deck.find((x) => x.term.startsWith(de));
      return [c.term, c.term2];
    };
    const right = (typed, de) => cards.matchTerm(typed, terms(de)).right;
    ok(right("Regressrecht", "Regress") && right("right of recourse", "Regress") && right("Regress", "Regress"), "German, English and the short form count");
    ok(right("Regresrecht", "Regress") && right("Solidaritetsprinzip", "Solid") && right("principle of solidraity", "Solid"), "a small typo counts");
    ok(cards.matchTerm("Regresrecht", terms("Regress")).exact === false && cards.matchTerm("regressrecht", terms("Regress")).exact === true, "a typo is right, but not exact");
    ok(right("Solidaritaetsprinzip", "Solid") && right("Solidaritatsprinzip", "Solid"), "ä as ae or a");
    ok(right("Vollkasko", "Motorfahrzeug-Teil") && right("Teilkaskoversicherung", "Motorfahrzeug-Teil") && right("Hausratversicherung", "Mobiliar") && right("Mobiliarversicherung", "Mobiliar"), "each side of a slash counts");
    ok(right("Unfallversicherung", "Unfall") && right("NBU", "Unfall") === false && right("Accident insurance", "Unfall"), "brackets may be left out");
    ok(!right("Franchise", "Regress") && !right("Risiko", "Franchise") && !right("Ris", "Risiko") && !right("Versicherung", "Privathaft"), "another term, a stub, or a generic word is not right");
    ok(!right("Deductable insurance", "Regress") && right("Deductable", "Franchise"), "Deductable is a typo of Deductible, not of recourse");
    ok(cards.distance("abcd", "abdc") === 1 && cards.distance("kitten", "sitting") === 3, "edit distance counts a swap as one");

    // ---- Learn: missed cards come back in the same round until all sit
    let round = cards.startRound(["a", "b", "c"]);
    round = cards.answerRound(round, true); // a
    round = cards.answerRound(round, false); // b missed
    same(round.queue.map((x) => x.id), ["c", "b"], "a missed card goes to the end of the round");
    same(round.streak, 0, "a miss ends the streak");
    round = cards.answerRound(round, true); // c
    same(cards.roundOf(round), 2, "the missed card comes up a second time: round 2");
    round = cards.answerRound(round, false); // b missed again
    round = cards.answerRound(round, true); // b
    same(round.queue.length, 0, "every card sits at the end");
    same(round.known, ["a", "c", "b"], "known in the order they sat");
    same(round.missed, { b: 2 }, "b needed three looks");
    const p1 = cards.progressAfter(undefined, true, "2026-11-29");
    const p2 = cards.progressAfter(p1, false, "2026-11-30");
    same([p1.box, p2.box, p2.right, p2.wrong], [0, 0, 1, 1], "progress: a box per card, back to 0 on a miss");
    const ordered = cards.order([{ id: "x" }, { id: "y" }, { id: "z" }], { x: { box: 3, last: "2026-11-28" }, z: { box: 0, last: "2026-11-29" } });
    same(ordered.map((c) => c.id), ["y", "z", "x"], "never seen first, then the weakest");
    const cleaned = cards.cleanRound({ ids: ["a", "evil", "b"], queue: [{ id: "a", pass: 9999 }, { id: "evil" }], known: ["b", "b"], missed: { a: 1, __proto__: { x: 1 }, evil: 3 }, streak: -4 }, new Set(["a", "b"]));
    same(cleaned, { ids: ["a", "b"], queue: [{ id: "a", pass: 999 }], known: ["b"], missed: { a: 1 }, streak: 0, topic: null }, "a saved round keeps only cards of the deck");
    same(cards.cleanCard({ term: " Risiko ", term2: "Risk", def: "x".repeat(900), topicId: "t9", material: "m1", page: 4 }, new Set(["t1"]), new Set(["m1"])).def.length, 700, "a card is cut to size");
    same(cards.mergeDeck(deck.slice(0, 2), [{ term: "Risk", term2: "Risiko", def: "Gefahr", def2: "danger", ex: "", ex2: "", topicId: "t1", material: null, page: null }, { term: "Prämie", term2: "Premium", def: "Preis", def2: "price", ex: "", ex2: "", topicId: "t1", material: null, page: null }]).map((c) => [c.term, c.def, c.from]), [["Risiko", "Gefahr", "objectives"], ["Solidaritätsprinzip", "", "objectives"], ["Prämie", "Preis", "theory"]], "the AI's explanations go onto the listed terms; new terms follow");

    // ---- the exam's mix: every kind, multiple choice at most one in five
    for (let n = 5; n <= 12; n++) {
      const q = ex.quota(n);
      ok(Object.values(q).reduce((a, b) => a + b, 0) === n, `quota for ${n} adds up to ${n}`);
      ok(q.choice <= Math.floor(n / 5) && q.case >= 1 && q.match >= 1 && q.truefalse >= 1 && q.calc >= 1, `quota for ${n}: every kind, choice at most one in five`);
    }
    same([ex.countFor(2), ex.countFor(6), ex.countFor(20)], [7, 9, 10], "7 to 10 questions");
    const many = Array.from({ length: 10 }, (_, i) => ({ id: "q" + i, group: "q" + i, kind: i < 4 ? "choice" : "short" }));
    same(ex.keepQuota(many).filter((q) => q.kind === "choice").length, 1, "four choices of ten: one stays (one in seven)");
    ok(ex.castFor(0).people.join() !== ex.castFor(1).people.join(), "another attempt, other people in the cases");

    // ---- an exam from the AI: flattened, checked, bilingual
    const B = (main, other = "") => ({ main, other });
    const blank = { context: B(""), prompt: B(""), parts: [], pairs: [], extra: [], choices: [], correct: -1, truth: false, answer: B(""), value: 0, unit: "", tolerance: 0, solution: B(""), points: 1, confirmed: true, book: 1, page: 1, topic: 0 };
    const raw = {
      items: [
        { ...blank, kind: "case", context: B("Lea hat einen Hund.", "Lea has a dog."), parts: [{ prompt: B("Welche Versicherung zahlt?", "Which insurance pays?"), answer: B("Privathaftpflichtversicherung", "Private liability insurance"), points: 2, number: false, value: 0, unit: "" }, { prompt: B("Wie viel?", "How much?"), answer: B("CHF 300"), points: 1, number: true, value: 300, unit: "CHF" }] },
        { ...blank, kind: "match", prompt: B("Ordnen Sie zu.", "Match."), pairs: [{ left: B("Hagel am Auto"), right: B("Teilkasko") }, { left: B("Grippe"), right: B("Krankenkasse") }, { left: B("Kündigung"), right: B("ALV") }], extra: [B("Gebäudeversicherung")] },
        { ...blank, kind: "truefalse", prompt: B("Höhere Franchise, höhere Prämie.", "Higher deductible, higher premium."), truth: false, answer: B("Je höher die Franchise, desto tiefer die Prämie.", "The higher the deductible, the lower the premium."), points: 2 },
        { ...blank, kind: "calc", prompt: B("Berechnen Sie die Entschädigung."), value: 18000, unit: "CHF", tolerance: 0, points: 3 },
        { ...blank, kind: "short", prompt: B("Wie heisst das Rückfordern?", "What is claiming back called?"), answer: B("Regress", "Recourse"), points: 1 },
        { ...blank, kind: "choice", prompt: B("Welche ist obligatorisch?"), choices: [B("Hausrat"), B("Gebäude"), B("Haftpflicht")], correct: 1 },
        { ...blank, kind: "choice", prompt: B("Noch eine Auswahl?"), choices: [B("a"), B("b")], correct: 0 },
        { ...blank, kind: "case", context: B("Zu kurz."), parts: [{ prompt: B("Nur eine?"), answer: B("Ja"), points: 1, number: false, value: 0, unit: "" }] },
      ],
    };
    const topics = [{ id: "t1", steps: [] }];
    const qs = ex.build(raw, { key: "final#1", topics });
    same(qs.filter((q) => q.kind === "choice").length, 1, "the second multiple choice is dropped (one in five)");
    ok(!qs.some((q) => q.context === "Zu kurz."), "a case with one part is dropped");
    const [a, b] = qs.filter((q) => q.kind === "case");
    same([a.id, a.label, a.group, a.type, b.type, b.value], ["final#1/q0a", "a)", "final#1/q0", "words", "number", 300], "a case becomes one question per part");
    same([a.context2, a.prompt2, a.answer2], ["Lea has a dog.", "Which insurance pays?", "Private liability insurance"], "the second language goes along");
    const m = qs.find((q) => q.kind === "match");
    same(m.pairs.map((p, i) => m.options[m.key[i]].text), ["Teilkasko", "Krankenkasse", "ALV"], "matching: the key points at the right options after shuffling");
    same(m.options.length, 4, "matching: one wrong option among them");
    same(ex.build(raw, { key: "final#1", topics }).find((q) => q.kind === "match").options, m.options, "the same key, the same order");
    const shown = ex.asked(m);
    ok(!("key" in shown) && !("answer" in shown) && !("solution" in shown), "the window gets no answers before handing in");
    const mix = ex.mixOf(qs);
    same(mix, { case: 1, match: 1, truefalse: 1, calc: 1, short: 1, choice: 1 }, "the mix counts a case once");
    ok(ex.examTask({ topics: [{ title: "Versicherungen", objectives: [] }], mix: ex.quota(9), langs: ["de", "en"], variant: 1, avoid: ["Lea hat einen Hund."], hasOldExam: false }).includes('"main" in German, "other" the same text in English'), "the prompt asks for German and English");

    // ---- typed answers and marking
    const id = (kind) => qs.find((q) => q.kind === kind).id;
    const tf = qs.find((q) => q.kind === "truefalse");
    same(ex.cleanDraft(qs, { [id("match")]: [3, "x", 9], [tf.id]: { truth: "yes", reason: 5 }, [id("calc")]: 18000, [id("calc") + "#way"]: "90/120", nope: "x" }), { [id("match")]: [3, -1, -1], [tf.id]: { truth: null, reason: "" }, [id("calc") + "#way"]: "90/120" }, "a draft keeps only what fits each question");
    const here = (q, v) => ex.markHere(q, v);
    same(here(m, m.key).points, 3, "matching all right: all points");
    same(here(m, [m.key[0], -1, m.key[2]]).points, 2, "matching: a point per pair");
    same(here(tf, { truth: true, reason: "weil" }).points, 0, "true or false: the wrong verdict gets nothing");
    same(here(tf, { truth: false, reason: "" }).points, 1, "the right verdict without reason: one point");
    ok(here(tf, { truth: false, reason: "lower premium" }).ask, "a reason goes to the AI");
    same(here(tf, { truth: false, reason: "The higher the deductible, the lower the premium." }).points, 2, "the expected reason in English: all points here");
    const calc = qs.find((q) => q.kind === "calc");
    same([here(calc, "18'000").points, here(calc, "18000.-").points, here(calc, "CHF 18 000").points], [3, 3, 3], "a number in any Swiss notation");
    ok(here(calc, "17000").ask, "a number that does not match goes to the AI (another notation is not wrong yet)");
    const short = qs.find((q) => q.kind === "short");
    same([here(short, "Regress").points, here(short, "recourse").points, here(short, "Regres").points], [1, 1, 1], "a short answer in German, English, with a typo");
    same(here(a, "private liability insurance").points, 2, "a case part answered in English");
    ok(here(a, "Die Haftpflicht von Lea, weil sie Halterin ist").ask, "a sentence goes to the AI");
    same(here(a, "").points, 0, "nothing typed: no points");

    const typed = { [a.id]: "ihre Haftpflicht", [b.id]: "300", [m.id]: m.key, [tf.id]: { truth: false, reason: "lower premium" }, [calc.id]: "18000", [short.id]: "Regress" };
    let asked = null;
    const ask = async (req) => {
      asked = req;
      return { results: [{ n: 0, points: 2, sure: true, note: "" }, { n: 1, points: 0, sure: false, note: "Kurz begründen." }] };
    };
    const marked = await ex.mark(qs, typed, { ask, langs: ["de", "en"] });
    ok(asked.prompt.includes("an answer in either language counts the same"), "the AI is told both languages count");
    same(marked.marks[a.id], { points: 2, max: 2, note: "", by: "model" }, "the AI's sure mark counts");
    same([marked.marks[tf.id].open, marked.marks[tf.id].points, marked.marks[tf.id].by], [true, 1, "model"], "unsure: left to the person, never wrong");
    same(marked.marks[b.id].by, "here", "numbers are marked here");
    const off = await ex.mark(qs, typed, { ask: async () => Promise.reject(Object.assign(new Error("offline"), { code: "offline" })), langs: ["de", "en"] });
    ok(off.offline && off.marks[a.id].open && off.marks[a.id].by === "self" && off.marks[tf.id].points === 1, "offline: words are compared by the person, the verdict point stays");
    let signedOut = false;
    await ex.mark(qs, typed, { ask: async () => Promise.reject(Object.assign(new Error("signedOut"), { code: "claudeSignedOut" })) }).catch((e) => (signedOut = e.code === "claudeSignedOut"));
    ok(signedOut, "signed out or a limit: the error is said (with try again), nothing is marked yet");
    const selfMarked = await ex.mark(qs, typed, { ask: null });
    ok(selfMarked.marks[a.id].open && selfMarked.marks[a.id].by === "self", "handed in to compare myself: words wait for the person");
    let cancelled = false;
    await ex.mark(qs, typed, { ask: async () => Promise.reject(Object.assign(new Error("cancelled"), { code: "cancelled" })) }).catch((e) => (cancelled = e.code === "cancelled"));
    ok(cancelled, "a cancelled marking stays cancelled");

    // ---- shared files: every field checked
    const ids = new Set(["m1"]);
    const topicIds = new Set(["t1"]);
    const back = qs.map((q) => ex.cleanQuestion(JSON.parse(JSON.stringify(ex.pack(q))), topicIds, ids));
    ok(back.every(Boolean), "every question comes back from a shared file");
    same(back.find((q) => q.kind === "match").key, m.key, "matching comes back with its key");
    same(ex.cleanQuestion({ ...ex.pack(m), key: [0, 1, 99] }, topicIds, ids), null, "a key that points nowhere is dropped");
    same(ex.cleanQuestion({ ...ex.pack(m), id: "__proto__" }, topicIds, ids), null, "an id that would be a special key is dropped");
    same(ex.cleanQuestion({ ...ex.pack(short), topicId: "t9" }, topicIds, ids), null, "a question of an unknown topic is dropped");
    same(ex.cleanQuestion({ ...ex.pack(short), prompt: { evil: 1 } }, topicIds, ids), null, "a prompt that is not text is dropped");
    same(ex.cleanQuestion({ ...ex.pack(calc), value: "18000" }, topicIds, ids), null, "a calculation without a number is dropped");
    same(ex.cleanQuestion({ ...ex.pack(short), material: "m7", page: 3 }, topicIds, ids).material, null, "a material that did not come along is not pointed at");
    same(ex.cleanQuestion({ ...ex.pack(short), prompt: "x".repeat(5000) }, topicIds, ids).prompt.length, 2000, "texts are cut to size");

    const share = require("../src/share");
    const exam = {
      name: "Test",
      date: "2026-12-01",
      time: { mode: "perDay", minutes: 30 },
      scale: "ch",
      target: 5,
      pace: "thorough",
      materials: [],
      strategy: { approach: "", objectives: [], topics: [{ id: "t1", title: "Versicherungen", why: "", share: 1, objectives: [], skipCost: "", steps: [{ id: "t1/q", kind: "quiz", questions: 4, minutes: 8 }] }] },
      sets: { "final#1": { key: "final#1", final: true, v: 2, variant: 1, langs: ["de", "en"], topicIds: ["t1"], titles: {}, questions: qs, draft: { [short.id]: "secret draft" }, result: { typed: { [short.id]: "secret" }, marks: {} } } },
      cards: { deck, progress: { [deck[0].id]: { box: 2 } } },
    };
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "aced-07b-"));
    const file = path.join(root, "x.aced");
    fs.writeFileSync(file, share.pack(exam, { chosen: [], appVersion: "0.7.0", pdfOf: () => null, textOf: () => null }));
    const doc = JSON.parse(require("../src/formats/zip").open(file).read("aced.json").toString("utf8"));
    ok(!JSON.stringify(doc).includes("secret") && !JSON.stringify(doc).includes('"box"'), "a shared file holds no typed answers and no card progress");
    const got = share.unpack(file, root);
    const set = got.sets["final#1"];
    ok(set && set.v === 2 && set.questions.length === qs.length && set.result === null, "the exam comes back from a shared file, unanswered");
    same(set.langs, ["de", "en"], "with its languages");
    fs.rmSync(root, { recursive: true, force: true });

    // ---- the window gets the deck only when it asks
    const store = require("../src/store");
    const view = store.view({ ...exam, done: {}, again: [], results: [], strategy: null });
    ok(view.cards && view.cards.count === deck.length && !view.cards.deck, "the exam view counts the cards, the deck stays behind");

    // ---- a 0.6 data file: copied once next to itself before 0.7 uses it
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aced-07b-data-"));
    const old = JSON.stringify({ settings: { lang: "de" }, exams: [{ id: "e1", name: "Alt", sets: {}, materials: [] }] });
    fs.writeFileSync(path.join(dir, "aced.json"), old);
    store.init({ dir, systemLang: "de" });
    store.init({ dir, systemLang: "de" });
    const kept = fs.readdirSync(dir).filter((f) => /^aced\.before-0\.7-.*\.json$/.test(f));
    same(kept.length, 1, "one copy before 0.7, not one per start");
    same(fs.readFileSync(path.join(dir, kept[0]), "utf8"), old, "the copy is the file as 0.6 left it");
    same(store.exams()[0].name, "Alt", "the 0.6 exam opens");
    fs.rmSync(dir, { recursive: true, force: true });
  } catch (err) {
    failed++;
    console.log("FAIL", err.stack);
  }
  console.log(`${failed ? "FAIL" : "ok"} cards and exam (0.7): ${passed} passed, ${failed} failed (${Math.round((Date.now() - started) / 1000)} s)`);
  app.exit(failed ? 1 : 0);
});
