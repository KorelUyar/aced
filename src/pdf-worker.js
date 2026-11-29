// Runs in its own process (Electron utilityProcess): reads the text of a PDF, page by page.
// A PDF is untrusted input, and a big book takes a while, so none of this happens in the
// main process. Nothing here touches the network.
const fs = require("fs");
const { pathToFileURL } = require("url");

const port = process.parentPort;

/** The text items of one page as lines, top to bottom. */
function pageText(content) {
  const lines = [];
  let line = "";
  let lastY = null;
  for (const item of content.items) {
    if (typeof item.str !== "string") continue;
    const y = item.transform ? item.transform[5] : lastY;
    if (lastY !== null && Math.abs(y - lastY) > 2 && line.trim()) {
      lines.push(line.trimEnd());
      line = "";
    }
    line += item.str;
    if (item.hasEOL) {
      lines.push(line.trimEnd());
      line = "";
    }
    lastY = y;
  }
  if (line.trim()) lines.push(line.trimEnd());
  return lines.join("\n").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

async function outlineOf(doc) {
  const out = [];
  const walk = async (items, depth) => {
    for (const item of items || []) {
      let page = null;
      try {
        const dest = typeof item.dest === "string" ? await doc.getDestination(item.dest) : item.dest;
        if (dest && dest[0]) page = (await doc.getPageIndex(dest[0])) + 1;
      } catch {
        // an outline entry that points nowhere
      }
      if (page && item.title) out.push({ title: item.title.replace(/\s+/g, " ").trim().slice(0, 160), page, depth });
      if (depth < 3) await walk(item.items, depth + 1);
    }
  };
  try {
    await walk(await doc.getOutline(), 0);
  } catch {
    // no outline
  }
  return out;
}

/** How many pages, and the sizes of the pages asked for: nothing is read. */
async function factsOf(pdfjs, doc, pages) {
  const sizes = [];
  for (const n of pages.slice(0, 8)) {
    if (!Number.isInteger(n) || n < 1 || n > doc.numPages) {
      sizes.push(null);
      continue;
    }
    const page = await doc.getPage(n);
    const [x0, y0, x1, y1] = page.view;
    sizes.push(page.rotate % 180 ? [y1 - y0, x1 - x0] : [x1 - x0, y1 - y0]);
    page.cleanup();
  }
  return { count: doc.numPages, sizes };
}

/**
 * The lines of one page, top to bottom: where each starts (a share of the page height, from the
 * top) and how it begins. For finding where an exercise is printed.
 */
async function linesOf(doc, n) {
  if (!Number.isInteger(n) || n < 1 || n > doc.numPages) return [];
  const page = await doc.getPage(n);
  const [, y0, , y1] = page.view;
  const height = y1 - y0 || 1;
  const rows = new Map();
  for (const item of (await page.getTextContent()).items) {
    if (!item.str || !item.str.trim()) continue;
    const y = Math.round(item.transform[5] / 2) * 2;
    const size = Math.abs(item.transform[3]) || 10;
    const row = rows.get(y) || { y, size, items: [] };
    row.items.push({ x: item.transform[4], str: item.str });
    rows.set(y, row);
  }
  page.cleanup();
  return [...rows.values()]
    .sort((a, b) => b.y - a.y)
    .map((r) => ({ top: Math.max(0, Math.min(1, (y1 - r.y - r.size) / height)), text: r.items.sort((a, b) => a.x - b.x).map((i) => i.str).join(" ").trim().slice(0, 40) }));
}

// ---- 0.7 (builder A): the book's own solutions behind «Lösung anzeigen».
// Some e-books keep each exercise's solution in a hidden form field that a button shows. pdf.js
// draws such a field when it is told to print it, so its text is read from the print drawing,
// with where each line sits on the page (PDF points, y from the bottom). The page's own lines
// come along, to match each solution line to the sub-question printed above it.
const compose = (o, i) => [o[0] * i[0] + o[2] * i[1], o[1] * i[0] + o[3] * i[1], o[0] * i[2] + o[2] * i[3], o[1] * i[2] + o[3] * i[3], o[0] * i[4] + o[2] * i[5] + o[4], o[1] * i[4] + o[3] * i[5] + o[5]];
const ID = [1, 0, 0, 1, 0, 0];
const six = (args) => (args.length >= 6 ? Array.from(args.slice(0, 6)) : args[0] && args[0].length >= 6 ? Array.from(args[0]).slice(0, 6) : ID);

async function solutionsOf(pdfjs, doc, n) {
  if (!Number.isInteger(n) || n < 1 || n > doc.numPages) return { rows: [], hidden: [] };
  const page = await doc.getPage(n);
  const rows = new Map();
  for (const item of (await page.getTextContent()).items) {
    if (!item.str || !item.str.trim()) continue;
    const y = Math.round(item.transform[5]);
    const key = [...rows.keys()].find((k) => Math.abs(k - y) <= 2) ?? y;
    const row = rows.get(key) || { y: key, items: [] };
    row.items.push({ x: item.transform[4], str: item.str });
    rows.set(key, row);
  }
  const anns = await page.getAnnotations();
  const hidden = new Set(anns.filter((a) => a.subtype === "Widget" && a.hidden).map((a) => a.id));
  const out = { rows: [...rows.values()].sort((a, b) => b.y - a.y).map((r) => ({ y: r.y, x: Math.min(...r.items.map((i) => i.x)), text: r.items.sort((a, b) => a.x - b.x).map((i) => i.str).join(" ").replace(/\s+/g, " ").trim().slice(0, 400) })), hidden: [] };
  if (hidden.size) {
    for (const id of hidden) doc.annotationStorage.setValue(id, { noPrint: false });
    const { OPS } = pdfjs;
    const ol = await page.getOperatorList({ intent: "print", annotationMode: pdfjs.AnnotationMode.ENABLE_STORAGE });
    let inside = false;
    let ctm = ID;
    const stack = [];
    let lm = ID;
    let tm = ID;
    let leading = 0;
    const lines = new Map();
    const put = (text) => {
      const y = Math.round(compose(ctm, tm)[5]);
      const x = compose(ctm, tm)[4];
      const key = [...lines.keys()].find((k) => Math.abs(k - y) <= 2) ?? y;
      const line = lines.get(key) || { y: key, parts: [] };
      line.parts.push({ x, text });
      lines.set(key, line);
    };
    for (let i = 0; i < ol.fnArray.length; i++) {
      const fn = ol.fnArray[i];
      const args = ol.argsArray[i] || [];
      if (fn === OPS.beginAnnotation) {
        inside = hidden.has(args[0]);
        ctm = inside ? compose(six([args[2]]), six([args[3]])) : ID;
        stack.length = 0;
        continue;
      }
      if (fn === OPS.endAnnotation) {
        inside = false;
        continue;
      }
      if (!inside) continue;
      if (fn === OPS.save) stack.push(ctm);
      else if (fn === OPS.restore) ctm = stack.pop() || ID;
      else if (fn === OPS.transform) ctm = compose(ctm, six(args));
      else if (fn === OPS.beginText) lm = tm = ID;
      else if (fn === OPS.setTextMatrix) lm = tm = six(args);
      else if (fn === OPS.setLeading) leading = Number(args[0]) || 0;
      else if (fn === OPS.moveText || fn === OPS.setLeadingMoveText) {
        if (fn === OPS.setLeadingMoveText) leading = -args[1];
        lm = tm = compose(lm, [1, 0, 0, 1, Number(args[0]) || 0, Number(args[1]) || 0]);
      } else if (fn === OPS.nextLine) lm = tm = compose(lm, [1, 0, 0, 1, 0, -leading]);
      else if (fn === OPS.showText || fn === OPS.showSpacedText || fn === OPS.nextLineShowText || fn === OPS.nextLineSetSpacingShowText) {
        if (fn === OPS.nextLineShowText || fn === OPS.nextLineSetSpacingShowText) lm = tm = compose(lm, [1, 0, 0, 1, 0, -leading]);
        let text = "";
        for (const g of args[0] || []) {
          if (g && typeof g === "object" && typeof g.unicode === "string") text += g.unicode;
          else if (typeof g === "number" && g < -200) text += " ";
        }
        if (text.trim()) put(text);
      }
      if (lines.size > 400) break;
    }
    out.hidden = [...lines.values()].sort((a, b) => b.y - a.y).map((l) => ({ y: l.y, text: l.parts.sort((a, b) => a.x - b.x).map((p) => p.text.trim()).join(" ").replace(/\s+/g, " ").trim().slice(0, 600) }));
  }
  page.cleanup();
  return out;
}

async function read(file, facts, lines, solve) {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  // In Node, pdf.js loads its "worker" into this same process; it still wants to be told where it is.
  pdfjs.GlobalWorkerOptions.workerSrc = pathToFileURL(require.resolve("pdfjs-dist/legacy/build/pdf.worker.mjs")).href;
  const data = new Uint8Array(fs.readFileSync(file));
  const task = pdfjs.getDocument({ data, useSystemFonts: true, disableFontFace: true, isEvalSupported: false, verbosity: 0 });
  const doc = await task.promise;
  if (Number.isInteger(solve)) {
    const out = { solutions: await solutionsOf(pdfjs, doc, solve) };
    await task.destroy();
    return out;
  }
  if (Number.isInteger(lines)) {
    const out = { lines: await linesOf(doc, lines) };
    await task.destroy();
    return out;
  }
  if (Array.isArray(facts)) {
    const out = await factsOf(pdfjs, doc, facts);
    await task.destroy();
    return out;
  }
  const pages = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n);
    pages.push(pageText(await page.getTextContent()));
    page.cleanup();
    if (n % 5 === 0 || n === doc.numPages) port.postMessage({ type: "progress", done: n, total: doc.numPages });
  }
  const outline = await outlineOf(doc);
  await task.destroy();
  return { pages, outline };
}

port.on("message", async ({ data }) => {
  try {
    port.postMessage({ type: "done", ...(await read(data.file, data.facts, data.lines, data.solve)) });
  } catch (err) {
    port.postMessage({ type: "error", message: String(err && err.message ? err.message : err) });
  }
});
