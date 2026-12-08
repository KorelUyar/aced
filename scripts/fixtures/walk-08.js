// The walk through a learning path, run inside the window (smoke-08.js, shots-08.js): every step
// answered from its own data (a round's explanation read on the way), the steps in `wrong` answered wrong on purpose. Returns
// [[key, type, feedback class], ...]. Kept as text: it is sent with executeJavaScript.
module.exports = String.raw`async (wrong = [], stopAt = null, onlyRounds = null) => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const q = (s) => document.querySelector(s);
  const qa = (s) => [...document.querySelectorAll(s)];
  const until = async (fn, ms = 4000) => { const end = Date.now() + ms; while (Date.now() < end) { if (fn()) return true; await sleep(30); } throw new Error("timeout in walk"); };
  const log = [];
  for (let guard = 0; guard < 160; guard++) {
    const c = window.__learn.current();
    // 0.8.1: a round's explanation comes first: read it, then on to the questions
    if (c.view === "intro") { if (stopAt && c.rid + ":intro" === stopAt) return log; q("[data-act]").click(); await sleep(20); continue; }
    if (!c.s) break;
    const k = c.rid + ":" + c.i;
    if (stopAt && k === stopAt) return log;
    const s = c.s;
    const bad = wrong.includes(k);
    const btn = () => q("[data-act]");
    const byJ = (sel, j) => qa(sel).find((b) => +b.dataset.j === j);
    switch (s.t) {
      case "card": btn().click(); break;
      case "mc": byJ(".lp-opt", bad ? (s.a + 1) % s.opts.length : s.a).click(); break;
      case "multi": for (const j of bad ? [s.a[0], s.opts.findIndex((_, x) => !s.a.includes(x))] : s.a) byJ(".lp-opt", j).click(); btn().click(); break;
      case "match":
        for (let j = 0; j < s.items.length; j++) { const it = s.items[j]; const n = (it.opts || s.opts).length; const row = q('.lp-row[data-j="' + j + '"]'); [...row.querySelectorAll(".lp-chip")].find((x) => +x.dataset.x === (bad && j === 0 ? (it.a + 1) % n : it.a)).click(); }
        btn().click(); break;
      case "pairs":
        if (bad) { byJ(".lp-col.l .lp-pc", 0).click(); byJ(".lp-col.r .lp-pc", 1).click(); await sleep(480); byJ(".lp-col.l .lp-pc", 1).click(); byJ(".lp-col.r .lp-pc", 0).click(); await sleep(480); }
        for (let j = 0; j < s.pairs.length; j++) { byJ(".lp-col.l .lp-pc", j).click(); byJ(".lp-col.r .lp-pc", j).click(); }
        break;
      case "order": { const ord = s.items.map((_, j) => j); if (bad) [ord[0], ord[1]] = [ord[1], ord[0]]; for (const j of ord) byJ(".lp-pool .lp-tile", j).click(); btn().click(); break; }
      case "gap": for (let g = 0; g < s.words.length; g++) qa(".lp-bank .word").find((b) => +b.dataset.w === (bad && g < 2 && s.words.length > 1 ? 1 - g : g)).click(); btn().click(); break;
      case "hunt": { const js = s.sents.map((x, j) => (x.bad ? j : -1)).filter((j) => j >= 0); for (const j of bad ? js.slice(1).concat([s.sents.findIndex((x) => !x.bad)]) : js) byJ(".lp-sent", j).click(); btn().click(); break; }
      case "recall": { const items = bad ? s.items.slice(0, Math.ceil(s.items.length / 2)) : s.items; const f = q(".lp-rin"); for (const it of items) { f.value = it.keys[0]; f.dispatchEvent(new Event("input", { bubbles: true })); } if (bad) btn().click(); break; }
      case "write": q(".lp-wtxt").value = "Test"; btn().click(); for (let j = 0; j < (bad ? 1 : s.rubric.length); j++) q('.lp-rb[data-j="' + j + '"]').click(); btn().click(); break;
    }
    if (s.t !== "card") {
      await until(() => q(".lp-fb") && !q(".lp-fb").hidden);
      log.push([k, s.t, q(".lp-fb").className.replace("lp-fb ", "")]);
      btn().click();
    }
    await sleep(20);
    if (q(".lp-end")) {
      const nx = q(".lp-end [data-next]");
      if (!nx || c.rid === "mock" || (onlyRounds && !onlyRounds.includes(nx.dataset.go && nx.dataset.go.split(":")[0]))) break;
      nx.click();
      await sleep(20);
    }
  }
  return log;
}`;
