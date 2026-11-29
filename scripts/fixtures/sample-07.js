// Made-up sample content for 0.7 (builder A), shared by scripts/shots-07.js and scripts/smoke-07.js:
// an invented textbook (a few pages), two small theory steps and one exercise with sub-questions.
const fs = require("fs");

/**
 * A few pages of an invented textbook, so the book beside the plan shows real pages: the
 * chapter on quadratic functions with the exercises the sample's tasks come from.
 */
async function sampleBook(file) {
  const { BrowserWindow } = require("electron");
  const pages = {
    88: ["4.2 Die Scheitelpunktform", "Jede quadratische Funktion lässt sich schreiben als f(x) = a(x − d)² + e. Der Punkt S(d | e) ist der Scheitelpunkt der Parabel.", "Ist a > 0, ist die Parabel nach oben geöffnet, ist a < 0, nach unten."],
    89: ["Quadratische Ergänzung", "Aus der Normalform f(x) = x² + px + q wird mit x² + px = (x + p/2)² − (p/2)² die Scheitelpunktform.", "Beispiel: x² − 6x + 5 = (x − 3)² − 9 + 5 = (x − 3)² − 4, also S(3 | −4)."],
    90: ["Parabeln zeichnen", "Trage zuerst den Scheitelpunkt ein. Gehe von dort 1 nach rechts und a nach oben, 2 nach rechts und 4a nach oben. Die Parabel ist symmetrisch zur Geraden x = d."],
    92: ["Aufgaben", "4  Bestimme den Scheitelpunkt der Parabel f(x) = x² − 4x + 1.", "5  Bestimme den Scheitelpunkt der Parabel f(x) = x² + 6x + 4.", "6  Bestimme den Scheitelpunkt der Parabel f(x) = −x² + 2x + 3.", "7  Bestimme den Scheitelpunkt der Parabel f(x) = 2x² − 8x + 3."],
    93: ["Aufgaben", "10  Gib die Gleichung der Parabel mit dem Scheitelpunkt S(−1 | 4) und a = 2 an.", "11  Zeichne die Parabel f(x) = (x − 1)² − 2 in ein Koordinatensystem. Wo schneidet sie die y-Achse?"],
    99: ["Aufgaben", "2  Löse die Gleichung x² − 7x + 12 = 0.", "3  Löse die Gleichung 2x² + 3x − 2 = 0.", "6  Wie viele Lösungen hat x² − 6x + 9 = 0?"],
  };
  const body = Array.from({ length: 112 }, (_, i) => {
    const n = i + 1;
    const [head, ...lines] = pages[n] || [n >= 80 ? "4 Quadratische Funktionen" : "Mathematik 1"];
    return `<section><p class="run">4 Quadratische Funktionen</p><h2>${head}</h2>${lines.map((l) => `<p>${l}</p>`).join("")}<p class="n">${n}</p></section>`;
  }).join("");
  const style = "section{break-after:page;position:relative;height:255mm;padding:6mm 4mm;font:13pt Georgia,serif;color:#1c1c1c}h2{font:600 17pt Helvetica,sans-serif;margin:10mm 0 6mm}p{margin:0 0 4mm;line-height:1.45}.run{font:9pt Helvetica,sans-serif;color:#888}.n{position:absolute;bottom:0;right:4mm;font:10pt Helvetica,sans-serif}";
  const w = new BrowserWindow({ show: false });
  await w.loadURL("data:text/html;charset=utf-8," + encodeURIComponent(`<meta charset="utf-8"><style>${style}</style><body>${body}</body>`));
  fs.writeFileSync(file, await w.webContents.printToPDF({ pageSize: "A4" }));
  w.destroy();
}


// Made-up content (not from any real book): two small steps on the vertex form, in German with
// English below, and exercise 10 with sub-questions.
const BITES = [
  {
    title: "Scheitelpunktform",
    titleSecond: "Vertex form",
    text: "Jede quadratische Funktion lässt sich als $f(x) = a(x - d)^2 + e$ schreiben. Der Punkt $S(d \\mid e)$ ist der Scheitelpunkt der Parabel. Ist a positiv, ist die Parabel nach oben geöffnet.",
    second: "Every quadratic function can be written as $f(x) = a(x - d)^2 + e$. The point $S(d \\mid e)$ is the vertex of the parabola. If a is positive, the parabola opens upwards.",
    terms: [{ term: "Scheitelpunkt", second: "vertex" }, { term: "nach oben geöffnet", second: "opens upwards" }],
    material: "m1",
    page: 88,
    exercises: ["10"],
    checks: [{ question: "Wie heisst der Punkt $S(d \\mid e)$?", second: "What is the point $S(d \\mid e)$ called?", answer: "Scheitelpunkt", accept: ["Scheitelpunkt", "vertex", "Scheitel"], keys: ["Scheitel|vertex"] }],
  },
  {
    title: "Quadratische Ergänzung",
    titleSecond: "Completing the square",
    text: "Aus der Normalform wird mit der quadratischen Ergänzung die Scheitelpunktform: $x^2 + px = (x + p/2)^2 - (p/2)^2$.",
    second: "Completing the square turns the standard form into the vertex form.",
    terms: [{ term: "quadratischen Ergänzung", second: "completing the square" }],
    material: "m1",
    page: 89,
    exercises: [],
    checks: [],
  },
];
const PARTS_TASK = {
  id: "t1/s1/10",
  step: "t1/s1",
  material: "m1",
  page: 93,
  label: "10",
  prompt: "Eine Parabel hat den Scheitelpunkt $S(-1 \\mid 4)$ und $a = 2$.",
  figure: null,
  type: "parts",
  checked: "none",
  minutes: 8,
  parts: require("../../src/parts").clean(
    [
      { label: "a", prompt: "Gib die Gleichung der Parabel an.", kind: "text", answer: "f(x) = 2(x + 1)^2 + 4", accept: ["f(x) = 2(x + 1)^2 + 4"], keys: [] },
      { group: "b", group_prompt: "Untersuche die Parabel.", label: "1", prompt: "Wo schneidet sie die y-Achse?", kind: "number", value: 6, unit: "", answer: "bei y = 6" },
      { group: "b", label: "2", prompt: "Ist sie nach oben oder nach unten geöffnet? Begründe.", kind: "long", answer: "Nach oben, weil a = 2 positiv ist.", accept: ["nach oben, weil a positiv ist", "upwards, because a is positive"], keys: ["oben|upwards", "positiv|positive"] },
    ],
    { trusted: true },
  ).map((p, i) => (i === 0 ? { ...p, checked: "book", solution: "f(x) = 2(x + 1)^2 + 4" } : p)),
};

module.exports = { sampleBook, BITES, PARTS_TASK };
