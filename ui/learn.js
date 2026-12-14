// 0.8: the learning path, played the way the hand-made reference trainer plays it. A home with
// one big button, the time against the person's budget, the rounds and the learning objectives;
// then one step at a time: the question first, the explanation after the answer; wrong ones come
// back in «review»; a mock exam with a grade on the exam's scale; a one-page cheat sheet. Since
// 0.8.1 a round opens with a short explanation («Kurz erklärt») where the course has one. The
// course is written by the person's AI (src/course.js checks it); rich fields arrive as safe HTML
// from a short allowlist.
//
// The player itself is plain DOM (ported from the reference trainer); the Preact part around it
// is the build screen and the book beside it.
import katex from "./vendor/katex/katex.mjs";
import { html, useState, useEffect, useRef, RunNote, materialOf, printed } from "./bits.js";
import { t, lang, errorText, errorCode } from "./i18n.js";
import { Book } from "./book.js";

const api = window.aced;
const L = (key, ...args) => t("lp_" + key, ...args);

// ------------------------------------------------------------------ text
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const unesc = (s) => s.replace(/&(amp|lt|gt|quot|#39);/g, (_, e) => ({ amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'" })[e]);
const MATH = /\$\$([\s\S]+?)\$\$|\$(?!\s)([^\n$<>]+?)(?<!\s)\$/g;
/** Safe HTML (escaped text or the course's allowlisted HTML) with its $…$ formulas drawn by KaTeX. */
function math(safe) {
  if (!safe.includes("$")) return safe;
  return safe.replace(MATH, (all, block, inline) => {
    try {
      return katex.renderToString(unesc(block ?? inline), { displayMode: block !== undefined, throwOnError: true, trust: false, strict: "ignore", output: "html", maxSize: 20, maxExpand: 200 });
    } catch {
      return all;
    }
  });
}
const P = (s) => math(esc(s)); // a plain field
const R = (s) => math(String(s ?? "")); // a rich field (already safe)

// 0.8.3: a step keeps its order while the app is open (re-opening it, or «Explanation» and back,
// used to deal the options anew). `dealing` names the step being drawn; each shuffle in it is kept.
const dealt = new Map();
let dealing = null;
let dealtN = 0;
const shuffle = (a) => {
  if (dealing) {
    const key = `${dealing}#${dealtN++}`;
    const keep = dealt.get(key);
    if (keep && keep.length === a.length) return keep.map((i) => a[i]);
    const idx = rawShuffle(a.map((_, i) => i));
    dealt.set(key, idx);
    return idx.map((i) => a[i]);
  }
  return rawShuffle(a);
};
const rawShuffle = (a) => {
  const b = a.slice();
  for (let i = b.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [b[i], b[j]] = [b[j], b[i]];
  }
  return b;
};
const shuffleNot = (a) => {
  if (a.length < 2) return a.slice();
  let b;
  do b = rawShuffle(a);
  while (b.every((x, i) => x === a[i]));
  if (dealing) {
    const key = `${dealing}#${dealtN++}`;
    const keep = dealt.get(key);
    if (keep && keep.length === a.length) return keep.map((i) => a[i]);
    dealt.set(key, b.map((x) => a.indexOf(x)));
  }
  return b;
};
// «claude-opus-5-5» → «Claude Opus 5.5»; other names as they are
const modelName = (id) => {
  const m = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?$/.exec(String(id || ""));
  return m ? `Claude ${m[1][0].toUpperCase()}${m[1].slice(1)} ${m[2]}${m[3] ? "." + m[3] : ""}` : id || "";
};
const norm = (s) => String(s).toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/\s+/g, " ").trim();
const pick = (a) => a[Math.floor(Math.random() * a.length)];

/** The grade for a share of the points on the exam's scale (same as src/course.js gradeOf). */
function gradeOf(share, scale) {
  const p = Math.max(0, Math.min(1, share));
  if (scale === "pct") return Math.round(p * 100);
  if (scale === "de") return Math.round((6 - 5 * p) * 10) / 10;
  return Math.round((1 + 5 * p) * 10) / 10;
}
const gradeText = (g, scale) => (scale === "pct" ? `${g} %` : g.toFixed(1));
const good = (g, scale) => (scale === "pct" ? g >= 80 : scale === "de" ? g <= 2 : g >= 5);
const pass = (g, scale) => (scale === "pct" ? g >= 60 : scale === "de" ? g <= 4 : g >= 4);

const CHECK = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>`;
const CROSS = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg>`;
const BOOK = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v15H6.5A2.5 2.5 0 0 0 4 20.5v-15Z"/><path d="M4 20.5A2.5 2.5 0 0 0 6.5 23H20v-5"/></svg>`;

// ------------------------------------------------------------------ the player (plain DOM)

/**
 * Mounts the player in `root`. opts: { course, learn, scale, date, examName, save(learn),
 * openBook(src), rebuild(), undo (bool), undoCourse(), toPlan(), addIntros() → Promise, busy() }.
 * Returns { destroy() }.
 */
export function mountPlayer(root, opts) {
  const C = opts.course;
  const ROUNDS = C.rounds;
  const MOCK = C.mock;
  const ALL = MOCK ? [...ROUNDS, MOCK] : ROUNDS;
  const scale = opts.scale || "ch";
  const budget = C.exam.budget || 120;
  const $ = (s, r = root) => r.querySelector(s);
  const byId = (id) => ALL.find((r) => r.id === id);
  const key = (rid, i) => `${rid}:${i}`;
  const stepOf = (k) => {
    const [rid, i] = k.split(":");
    const r = byId(rid);
    return r && r.steps[+i] ? { r, i: +i, s: r.steps[+i] } : null;
  };
  const scored = (s) => s.t !== "card";
  // 0.8.1: a round's explanation; read once, it is `seen` under "<round>:intro" (the steps' keys stay)
  const ikey = (r) => `${r.id}:intro`;
  /** Where a round starts: its explanation while it is unread, else the step. */
  const entry = (r, i) => (r.intro && !S.seen[ikey(r)] ? ikey(r) : `${r.id}:${i}`);

  const fresh = () => ({ v: 1, updated: 0, steps: {}, wrong: [], combo: 0, best: 0, secs: 0, mock: null, seen: {} });
  let S = Object.assign(fresh(), opts.learn || {});
  let saveT = 0;
  const save = () => {
    S.updated = Date.now();
    clearTimeout(saveT);
    saveT = setTimeout(() => {
      // saved: destroy() must not send this progress again (after "undo course" or a rebuild it
      // would land on the other course and overwrite its progress)
      saveT = 0;
      opts.save(JSON.parse(JSON.stringify(S)));
    }, 600);
    renderTop();
  };

  // ---------------------------------------------------------------- progress maths
  const best = (k) => S.steps[k]?.best ?? 0;
  function roundStats(r) {
    const ks = r.steps.map((s, i) => ({ s, k: key(r.id, i) }));
    const sc = ks.filter((x) => scored(x.s));
    const done = ks.filter((x) => S.steps[x.k] || S.seen[x.k]).length;
    const score = sc.length ? sc.reduce((a, x) => a + best(x.k), 0) / sc.length : 0;
    return { total: ks.length, done, score };
  }
  const roundDone = (r) => roundStats(r).done >= r.steps.length;
  function readiness(lz) {
    let w = 0,
      got = 0;
    for (const r of lz ? ALL : ROUNDS)
      r.steps.forEach((s, i) => {
        if (!scored(s) || (lz && s.lz !== lz)) return;
        w += 1;
        got += best(key(r.id, i));
      });
    if (!lz && S.mock && S.mock.max) return Math.round((((got / Math.max(1, w)) * 2 + S.mock.points / S.mock.max) / 3) * 100);
    return w ? Math.round((got / w) * 100) : 0;
  }
  const planned = ROUNDS.reduce((a, r) => a + r.minutes, 0) + (MOCK ? MOCK.minutes : 0);
  const firstOpen = (r) => {
    const i = r.steps.findIndex((s, j) => !S.steps[key(r.id, j)] && !S.seen[key(r.id, j)]);
    return i < 0 ? 0 : i;
  };
  function nextUp() {
    for (const r of ROUNDS) if (!roundDone(r)) return { r, i: firstOpen(r) };
    if (MOCK && !S.mock) return { r: MOCK, i: 0 };
    return null;
  }

  // ---------------------------------------------------------------- the study clock (active time only)
  let lastAct = Date.now();
  let inSteps = false;
  const act = () => (lastAct = Date.now());
  const ACTS = ["pointerdown", "keydown", "input"];
  ACTS.forEach((e) => root.addEventListener(e, act, true));
  const clock = setInterval(() => {
    if (document.hidden || !inSteps || Date.now() - lastAct > 90000 || !root.isConnected) return;
    S.secs = (S.secs || 0) + 1;
    if (S.secs % 20 === 0) save();
    else renderTop();
  }, 1000);

  // ---------------------------------------------------------------- the top line of the player
  function renderTop() {
    const top = $(".lp-top");
    if (!top) return;
    if (view.name === "home") return void (top.innerHTML = "");
    const mins = Math.floor((S.secs || 0) / 60);
    top.innerHTML = `<span class="lp-pill ${mins >= budget ? "over" : ""}" title="${esc(L("clockTitle", budget))}">${esc(L("clock", mins, budget))}</span>${(S.combo || 0) >= 3 ? `<span class="lp-pill combo">${esc(L("streak", S.combo))}</span>` : ""}<span class="lp-pill">${esc(L("ready", readiness()))}</span>`;
  }

  // ---------------------------------------------------------------- views
  let view = { name: "home" };
  let mockRun = null;
  let cleanup = null; // what the current step leaves behind (a timer)
  const go = (v) => {
    if (cleanup) cleanup();
    cleanup = null;
    view = v;
    draw();
  };
  function draw() {
    inSteps = view.name === "step" || view.name === "intro"; // reading counts as learning time
    root.dataset.view = view.name;
    if (view.name === "home") home();
    else if (view.name === "intro") intro(view);
    else if (view.name === "spick") spick();
    else if (view.name === "review") review();
    else if (view.name === "step") play(view);
    root.scrollTop = 0;
    root.closest(".lp-main")?.scrollTo(0, 0);
  }

  function shell(inner) {
    root.innerHTML = `<div class="lp-top"></div>${inner}`;
    renderTop();
  }

  function home() {
    const n = nextUp();
    const mins = Math.floor((S.secs || 0) / 60);
    const left = Math.max(0, planned - ROUNDS.filter(roundDone).reduce((a, r) => a + r.minutes, 0) - (MOCK && S.mock ? MOCK.minutes : 0));
    const started = Object.keys(S.steps).length + Object.keys(S.seen).length > 0;
    const wrong = S.wrong.filter(stepOf);
    const rdy = readiness();
    const cardsWord = (k) => L("cards", k);
    const lacking = ROUNDS.filter((r) => !r.intro).length; // a course from 0.8.0: rounds without an explanation
    const primary = n
      ? `<button class="lp-btn primary big" data-next data-go="${entry(n.r, n.i)}">${esc(started ? L("cont") : L("start"))}<span>${esc(n.r.id === "mock" ? L("mock") : L("roundN", ROUNDS.indexOf(n.r) + 1, n.r.title))}</span></button>`
      : wrong.length
        ? `<button class="lp-btn primary big" data-next data-review>${esc(L("reviewBig"))}<span>${esc(cardsWord(wrong.length))}</span></button>`
        : `<button class="lp-btn primary big" data-next data-spick>${esc(L("spickRead"))}<span>${esc(L("spickSub"))}</span></button>`;
    shell(`
<section class="lp-hero">
  <p class="lp-kicker">${esc(L("kicker", opts.date))}</p>
  <h1>${esc(C.exam.title || opts.examName)}</h1>
  <p class="lp-lead">${esc(started ? (rdy >= 80 ? L("leadReady") : rdy >= 45 ? L("leadMid") : L("leadLow")) : L(lacking < ROUNDS.length ? "leadNewIntro" : "leadNew"))}</p>
  <div class="lp-cta">
    ${primary}
    ${n && wrong.length ? `<button class="lp-btn" data-review>${esc(L("reviewN", wrong.length))}</button>` : ""}
    ${n || wrong.length ? `<button class="lp-btn" data-spick>${esc(L("spick"))}</button>` : MOCK ? `<button class="lp-btn" data-go="mock:0">${esc(L("mockAgain"))}</button>` : ""}
  </div>
</section>
${lacking && opts.addIntros ? `<section class="lp-introoffer" role="note">
  <p>${esc(L("introOffer"))}</p>
  <p class="lp-ioline"><button class="lp-btn small" data-intros ${opts.busy && opts.busy() ? "disabled" : ""}>${esc(L("introBtn"))}</button><span class="lp-small">${esc(L("introCost", lacking))}</span></p>
</section>` : ""}
<section class="lp-budget">
  <div class="lp-bline"><b>${esc(L("minutes", mins))}</b> ${esc(L("learned"))} <span>${esc(left ? L("planned", left) : L("allDone"))} · ${esc(L("max", budget))}</span></div>
  <div class="lp-bar"><i style="width:${Math.min(100, (mins / budget) * 100)}%"></i><s style="left:${Math.min(100, (planned / budget) * 100)}%"></s></div>
</section>
<section>
  <h2>${esc(L("rounds"))}</h2>
  <ol class="lp-rounds">
    ${ROUNDS.map((r, k) => {
      const st = roundStats(r);
      const done = st.done >= st.total;
      return `<li class="${done ? "done" : st.done ? "half" : ""}"><button data-go="${entry(r, firstOpen(r))}">
        <span class="lp-num">${done ? CHECK : k + 1}</span>
        <span class="lp-rt"><b>${P(r.title)}</b>${r.sub && !ROUNDS.slice(0, k).some((o) => o.sub === r.sub) ? `<small>${P(r.sub)}</small>` : ""}</span>
        <span class="lp-rm">${done ? `${Math.round(st.score * 100)} %` : esc(L("minutes", r.minutes))}</span>
        <span class="lp-rbar"><i style="width:${(st.done / st.total) * 100}%"></i></span>
      </button></li>`;
    }).join("")}
    ${MOCK ? `<li class="boss ${S.mock ? "done" : ""}"><button data-go="mock:0">
        <span class="lp-num">${S.mock ? CHECK : "★"}</span>
        <span class="lp-rt"><b>${esc(L("mock"))}</b><small>${esc(S.mock ? L("mockLast", S.mock.points, S.mock.max) : MOCK.sub || L("mockSub"))}</small></span>
        <span class="lp-rm">${S.mock ? esc(L("gradeShort", gradeText(S.mock.grade, scale))) : esc(L("minutes", MOCK.minutes))}</span>
      </button></li>` : ""}
  </ol>
</section>
${C.lz.length ? `<section class="lp-lz">
  <h2>${esc(L("lzTitle"))} <small>${esc(L("lzSub"))}</small></h2>
  <ul>${C.lz.map((l) => {
    const p = readiness(l.id);
    return `<li class="${p >= 80 ? "ok" : ""}"><span>${P(l.text)}</span><span class="lp-lzbar"><i style="width:${p}%"></i></span><b>${p} %</b></li>`;
  }).join("")}</ul>
</section>` : ""}
<footer class="lp-foot">
  <p>${esc(L("from", C.made || "", modelName(C.model)))}</p>
  <p class="lp-keys">${esc(L("keys"))}</p>
  <p class="lp-links">${opts.rebuild ? `<button class="lp-link" data-rebuild>${esc(L("rebuild"))}</button>` : ""}${opts.undo ? `<button class="lp-link" data-undo>${esc(L("undoCourse"))}</button>` : ""}<button class="lp-link" data-reset>${esc(L("reset"))}</button></p>
</footer>`);
    // two taps for what cannot be taken back easily (the button asks in its own row)
    const twice = (sel, sure, fn) => {
      const b = $(sel);
      if (!b) return;
      let armed = false;
      b.addEventListener("click", () => {
        if (!armed) {
          armed = true;
          const was = b.textContent;
          b.textContent = sure;
          setTimeout(() => {
            armed = false;
            if (b.isConnected) b.textContent = was;
          }, 4000);
          return;
        }
        fn();
      });
    };
    twice("[data-rebuild]", L("rebuildSure"), () => opts.rebuild());
    twice("[data-reset]", L("resetSure"), () => {
      const old = S;
      S = fresh();
      save();
      home();
      toast(L("resetDone"), L("undoBtn"), () => {
        S = old;
        save();
        home();
      });
    });
    $("[data-undo]")?.addEventListener("click", () => opts.undoCourse());
    // 0.8.1: explanations for a course without them (one AI request per round; the player comes back with them)
    $("[data-intros]")?.addEventListener("click", (e) => {
      const b = e.currentTarget;
      b.disabled = true;
      Promise.resolve(opts.addIntros()).catch(() => {}).finally(() => b.isConnected && (b.disabled = false));
    });
  }

  // (taken off again in destroy(): the root stays when the course changes, e.g. explanations added)
  const onClick = (e) => {
    const g = e.target.closest("[data-go]");
    if (g && root.contains(g)) {
      const [rid, i] = g.dataset.go.split(":");
      if (i === "intro" && byId(rid)?.intro) return go({ name: "intro", r: byId(rid) });
      return go({ name: "step", r: byId(rid), i: +i || 0, mode: rid === "mock" ? "mock" : "round" });
    }
    // the explanation again, from a step; its button leads back to that very step
    if (e.target.closest("[data-intro]") && view.name === "step" && view.r.intro) return go({ name: "intro", r: view.r, back: view });
    if (e.target.closest("[data-review]")) return go({ name: "review" });
    if (e.target.closest("[data-spick]")) return go({ name: "spick" });
    if (e.target.closest("[data-home]")) return go({ name: "home" });
    if (e.target.closest("[data-print]")) return window.print();
    const book = e.target.closest("[data-book]");
    if (book) {
      const [material, page] = book.dataset.book.split("|");
      opts.openBook({ material, page: +page });
    }
  };
  root.addEventListener("click", onClick);

  let toastT = 0;
  function toast(text, button, fn) {
    let el = $(".lp-toast");
    if (!el) {
      el = document.createElement("div");
      el.className = "lp-toast";
      el.setAttribute("role", "status");
      root.append(el);
    }
    el.innerHTML = `<span>${esc(text)}</span>${button ? `<button type="button">${esc(button)}</button>` : ""}`;
    el.hidden = false;
    const b = el.querySelector("button");
    if (b)
      b.onclick = () => {
        el.hidden = true;
        fn();
      };
    clearTimeout(toastT);
    toastT = setTimeout(() => (el.hidden = true), button ? 8000 : 2600);
  }

  // ---------------------------------------------------------------- one step
  let current = null; // { ui, btn, finished }
  function play(ctx) {
    const { r, i } = ctx;
    const s = r.steps[i];
    const k = key(r.id, i);
    if (ctx.mode === "mock" && (!mockRun || i === 0)) mockRun = { start: Date.now(), got: {} };
    const segs = ctx.mode === "review" ? ctx.list.length : r.steps.length;
    const at = ctx.mode === "review" ? ctx.pos : i;
    const label =
      ctx.mode === "review" ? L("labelReview", at + 1, segs) : ctx.mode === "mock" ? L("labelMock", i + 1, segs, s.points || 1) : L("labelRound", ROUNDS.indexOf(r) + 1, r.title, i + 1, segs);
    shell(`
<div class="lp-stepbar">
  <button class="lp-x" data-home aria-label="${esc(L("overview"))}">${CROSS}</button>
  <div class="lp-segs">${Array.from({ length: segs }, (_, j) => `<i class="${j < at ? "past" : j === at ? "now" : ""}"></i>`).join("")}</div>
  ${r.intro && ctx.mode !== "mock" ? `<button class="lp-ex" data-intro title="${esc(L("exTitle"))}">${BOOK}<span>${esc(L("ex"))}</span></button>` : ""}
</div>
<article class="lp-step t-${s.t}">
  <p class="lp-label">${esc(label)}</p>
  <span class="lp-tag">${esc(L("tag_" + s.t))}</span>
  ${s.t === "card" ? `<h2>${P(s.title)}</h2><div class="lp-cardbody">${R(s.body)}</div>` : `<h2>${P(s.q)}</h2>`}
  <div class="lp-body"></div>
  <div class="lp-fb" hidden></div>
</article>
<div class="lp-act"><button class="lp-btn primary wide" data-act disabled>${esc(L("check"))}</button></div>`);
    const body = $(".lp-body"),
      btn = $("[data-act]"),
      fb = $(".lp-fb");
    let finished = false;
    dealing = `${C.id || ""}|${ctx.mode || ""}|${r.id}:${ctx.i}`;
    dealtN = 0;
    const ui = TYPES[s.t](s, body, {
      ready: (on) => !finished && (btn.disabled = !on),
      finish: (score) => done(score),
      setBtn: (text) => (btn.textContent = text),
      onLeave: (fn) => (cleanup = fn),
    });
    dealing = null;
    current = { ui, btn, s, body, get finished() { return finished; } };
    btn.addEventListener("click", () => (finished ? next() : ui.check()));

    function done(score) {
      if (finished) return;
      finished = true;
      body.classList.add("locked");
      if (score == null) {
        S.seen[k] = 1;
        save();
        return next();
      }
      const prev = S.steps[k];
      S.steps[k] = { best: Math.max(prev?.best ?? 0, score), last: score, n: (prev?.n || 0) + 1 };
      const ok = score >= 0.8;
      if (ok) {
        S.combo = (S.combo || 0) + 1;
        S.best = Math.max(S.best || 0, S.combo);
        S.wrong = S.wrong.filter((x) => x !== k);
      } else {
        S.combo = 0;
        if (ctx.mode !== "mock" && !S.wrong.includes(k)) S.wrong.push(k);
      }
      if (ctx.mode === "mock") mockRun.got[i] = Math.round(score * (s.points || 1) * 2) / 2;
      save();
      const head = score >= 0.999 ? pick(L("rightWords")) : score >= 0.6 ? L("almost") : L("notYet");
      const pts = ctx.mode === "mock" ? ` <span class="lp-pts">${esc(L("pointsOf", mockRun.got[i], s.points || 1))}</span>` : "";
      const book = s.src && opts.bookable(s.src) ? `<button class="lp-booklink" data-book="${esc(s.src.material)}|${s.src.page}">${esc(opts.pageText(s.src))}</button>` : "";
      fb.className = "lp-fb " + (score >= 0.999 ? "good" : score >= 0.6 ? "mid" : "bad");
      fb.innerHTML = `<p class="lp-fbh">${esc(head)}${pts}${S.combo >= 3 && ok ? ` <span class="lp-streak">${esc(L("streak", S.combo))}</span>` : ""}</p>${s.why ? `<p>${R(s.why)}</p>` : ""}${!ok && ctx.mode !== "mock" ? `<p class="lp-small">${esc(L("backLater"))}</p>` : ""}${book}`;
      fb.hidden = false;
      btn.disabled = false;
      btn.textContent = L("next");
      requestAnimationFrame(() => fb.scrollIntoView({ block: "nearest", behavior: "smooth" }));
    }

    function next() {
      if (ctx.mode === "review") {
        const pos = ctx.pos + 1;
        if (pos >= ctx.list.length) return reviewEnd();
        const st = stepOf(ctx.list[pos]);
        return go({ name: "step", r: st.r, i: st.i, mode: "review", list: ctx.list, pos });
      }
      if (i + 1 < r.steps.length) return go({ name: "step", r, i: i + 1, mode: ctx.mode });
      return ctx.mode === "mock" ? mockEnd() : roundEnd(r);
    }
  }

  function roundEnd(r) {
    inSteps = false;
    current = null;
    view = { name: "end" };
    const st = roundStats(r);
    const k = ROUNDS.indexOf(r);
    const nx = ROUNDS[k + 1];
    const score = Math.round(st.score * 100);
    shell(`<section class="lp-end">
  <p class="lp-kicker">${esc(L("roundDone", k + 1))}</p>
  <h1>${P(r.title)}</h1>
  <p class="lp-bignum">${score} %</p>
  <p class="lp-lead">${esc(score >= 90 ? L("endHigh") : score >= 70 ? L("endMid") : L("endLow"))}</p>
  <div class="lp-cta">
    ${nx ? `<button class="lp-btn primary big" data-go="${nx.intro ? ikey(nx) : `${nx.id}:0`}" data-next>${esc(L("next"))}<span>${esc(L("roundN", k + 2, nx.title))}</span></button>` : MOCK ? `<button class="lp-btn primary big" data-go="mock:0" data-next>${esc(L("next"))}<span>${esc(L("mock"))}</span></button>` : ""}
    <button class="lp-btn" data-home>${esc(L("overview"))}</button>
  </div>
</section>`);
  }

  // ---------------------------------------------------------------- a round's explanation (0.8.1)
  // Read before the first question («Kurz erklärt»); from a step it opens again and leads back there.
  function intro(ctx) {
    const r = ctx.r;
    current = null;
    const k = ROUNDS.indexOf(r);
    const st = roundStats(r);
    const again = Boolean(S.seen[ikey(r)]);
    shell(`
<div class="lp-stepbar">
  <button class="lp-x" data-home aria-label="${esc(L("overview"))}">${CROSS}</button>
  <div class="lp-segs">${r.steps.map(() => "<i></i>").join("")}</div>
</div>
<article class="lp-step lp-intro">
  <p class="lp-label">${esc(L("labelIntro", k + 1, r.title, r.intro.minutes))}</p>
  <span class="lp-tag">${esc(L("tag_intro"))}</span>
  <h2>${P(r.intro.title)}</h2>
  <div class="lp-introbody">${R(r.intro.body)}</div>
  <p class="lp-small">${esc(L("introAfter", r.steps.filter(scored).length))}</p>
</article>
<div class="lp-act"><button class="lp-btn primary wide" data-act>${esc(ctx.back || (again && st.done) ? L("introBack") : L("introGo"))}</button></div>`);
    $("[data-act]").addEventListener("click", () => {
      if (!S.seen[ikey(r)]) {
        S.seen[ikey(r)] = 1;
        save();
      }
      if (ctx.back) return go(ctx.back);
      go({ name: "step", r, i: st.done > 0 && st.done < st.total ? firstOpen(r) : 0, mode: "round" });
    });
  }

  function mockEnd() {
    inSteps = false;
    current = null;
    view = { name: "end" };
    const steps = MOCK.steps;
    const max = steps.reduce((a, s) => a + (s.points || 1), 0);
    const got = steps.reduce((a, s, i) => a + (mockRun?.got[i] ?? Math.round(best(key("mock", i)) * (s.points || 1) * 2) / 2), 0);
    const g = gradeOf(got / max, scale);
    const mins = mockRun ? Math.round((Date.now() - mockRun.start) / 60000) : 0;
    S.mock = { points: got, max, grade: g, at: Date.now(), mins };
    mockRun = null;
    save();
    const weak = steps
      .map((s, i) => ({ s, b: best(key("mock", i)) }))
      .filter((x) => x.b < 0.8)
      .map((x) => C.lz.find((l) => l.id === x.s.lz)?.text)
      .filter((v, j, a) => v && a.indexOf(v) === j);
    const wrong = S.wrong.filter(stepOf).length;
    shell(`<section class="lp-end">
  <p class="lp-kicker">${esc(L("mockMarked", mins))}</p>
  <h1>${esc(L("gradeShort", gradeText(g, scale)))}</h1>
  <p class="lp-bignum small">${esc(L("pointsOfLong", got, max))}</p>
  <p class="lp-lead">${esc(L("gradeHow_" + scale))} ${esc(good(g, scale) ? L("mockHigh") : pass(g, scale) ? L("mockMid") : L("mockLow"))}</p>
  ${MOCK.note ? `<p class="lp-small">${P(MOCK.note)}</p>` : ""}
  ${weak.length ? `<h2>${esc(L("shaky"))}</h2><ul class="lp-weak">${weak.map((w) => `<li>${P(w)}</li>`).join("")}</ul>` : ""}
  <div class="lp-cta">
    ${wrong ? `<button class="lp-btn primary big" data-review data-next>${esc(L("reviewBig"))}<span>${esc(L("cards", wrong))}</span></button>` : ""}
    <button class="lp-btn" data-spick>${esc(L("spick"))}</button>
    <button class="lp-btn" data-home>${esc(L("overview"))}</button>
  </div>
</section>`);
  }

  function review() {
    const list = S.wrong.filter(stepOf);
    if (!list.length) {
      view = { name: "end" };
      return shell(`<section class="lp-end"><p class="lp-kicker">${esc(L("reviewKicker"))}</p><h1>${esc(L("nothing"))}</h1><p class="lp-lead">${esc(L("nothingP"))}</p><div class="lp-cta"><button class="lp-btn primary big" data-home data-next>${esc(L("overview"))}</button></div></section>`);
    }
    const st = stepOf(list[0]);
    go({ name: "step", r: st.r, i: st.i, mode: "review", list: list.slice(), pos: 0 });
  }
  function reviewEnd() {
    inSteps = false;
    current = null;
    view = { name: "end" };
    const left = S.wrong.filter(stepOf).length;
    shell(`<section class="lp-end"><p class="lp-kicker">${esc(L("reviewDone"))}</p><h1>${esc(left ? L("left", left) : L("allSits"))}</h1><p class="lp-lead">${esc(left ? L("leftP") : L("emptyP"))}</p><div class="lp-cta">${left ? `<button class="lp-btn primary big" data-review data-next>${esc(L("again"))}<span>${esc(L("cards", left))}</span></button>` : ""}<button class="lp-btn" data-home>${esc(L("overview"))}</button></div></section>`);
  }

  function spick() {
    shell(`<div class="lp-stepbar"><button class="lp-x" data-home aria-label="${esc(L("overview"))}">${CROSS}</button><b class="lp-sptitle">${esc(L("spickTitle"))}</b><button class="lp-btn small" data-print>${esc(L("print"))}</button></div>
<article class="lp-spick">${C.spick ? R(C.spick) : `<p>${esc(L("noSpick"))}</p>`}</article>`);
  }

  // ---------------------------------------------------------------- step types
  // Each: (step, body, api) → { check(), key(n) }. api.ready(bool), api.finish(score 0..1 | null), api.setBtn(text)
  const TYPES = {
    card(s, body, api) {
      api.setBtn(L("gotIt"));
      api.ready(true);
      return { check: () => api.finish(null) };
    },

    mc(s, body, api) {
      const order = shuffle(s.opts.map((_, j) => j));
      body.innerHTML = `<div class="lp-opts">${order.map((j, n) => `<button class="lp-opt" data-j="${j}"><kbd>${n + 1}</kbd>${P(s.opts[j])}</button>`).join("")}</div>`;
      api.setBtn(L("tap"));
      const choose = (b) => {
        if (!b || body.classList.contains("locked")) return;
        const j = +b.dataset.j;
        body.querySelectorAll(".lp-opt").forEach((o) => +o.dataset.j === s.a && o.classList.add("right"));
        if (j !== s.a) b.classList.add("wrong");
        api.finish(j === s.a ? 1 : 0);
      };
      body.addEventListener("click", (e) => choose(e.target.closest(".lp-opt")));
      return { check() {}, key: (n) => choose(body.querySelectorAll(".lp-opt")[n]) };
    },

    multi(s, body, api) {
      const order = shuffle(s.opts.map((_, j) => j));
      const on = new Set();
      body.innerHTML = `<p class="lp-hint">${esc(L("multiHint"))}</p><div class="lp-opts">${order.map((j, n) => `<button class="lp-opt tick" data-j="${j}"><kbd>${n + 1}</kbd>${P(s.opts[j])}</button>`).join("")}</div>`;
      const toggle = (b) => {
        if (!b || body.classList.contains("locked")) return;
        const j = +b.dataset.j;
        on.has(j) ? on.delete(j) : on.add(j);
        b.classList.toggle("on", on.has(j));
        api.ready(on.size > 0);
      };
      body.addEventListener("click", (e) => toggle(e.target.closest(".lp-opt")));
      return {
        key: (n) => toggle(body.querySelectorAll(".lp-opt")[n]),
        check() {
          let right = 0,
            bad = 0;
          body.querySelectorAll(".lp-opt").forEach((o) => {
            const j = +o.dataset.j;
            const should = s.a.includes(j);
            if (should && on.has(j)) (right++, o.classList.add("right"));
            else if (should) o.classList.add("missed");
            else if (on.has(j)) (bad++, o.classList.add("wrong"));
          });
          api.finish(Math.max(0, (right - bad) / s.a.length));
        },
      };
    },

    match(s, body, api) {
      const items = shuffle(s.items.map((it, j) => ({ ...it, j })));
      const chosen = {};
      body.innerHTML = `<div class="lp-rows">${items
        .map((it) => {
          const opts = it.opts || s.opts;
          return `<div class="lp-row" data-j="${it.j}"><p>${P(it.s)}</p><div class="lp-chips ${opts.length > 3 ? "many" : opts.length === 3 ? "three" : ""}">${opts.map((o, x) => `<button class="lp-chip" data-x="${x}">${P(o)}</button>`).join("")}</div></div>`;
        })
        .join("")}</div>`;
      const set = (c) => {
        if (!c || body.classList.contains("locked")) return;
        const row = c.closest(".lp-row");
        row.querySelectorAll(".lp-chip").forEach((x) => x.classList.toggle("on", x === c));
        chosen[row.dataset.j] = +c.dataset.x;
        row.classList.add("set");
        api.ready(Object.keys(chosen).length === s.items.length);
        const nextRow = body.querySelector(".lp-row:not(.set)");
        if (nextRow && nextRow.getBoundingClientRect().top > window.innerHeight * 0.7) nextRow.scrollIntoView({ block: "center", behavior: "smooth" });
      };
      body.addEventListener("click", (e) => set(e.target.closest(".lp-chip")));
      return {
        key: (n) => {
          const row = body.querySelector(".lp-row:not(.set)") || body.querySelector(".lp-row");
          if (row) set(row.querySelectorAll(".lp-chip")[n]);
        },
        check() {
          let right = 0;
          body.querySelectorAll(".lp-row").forEach((row) => {
            const it = s.items[+row.dataset.j];
            const got = chosen[row.dataset.j];
            row.querySelectorAll(".lp-chip").forEach((c) => {
              const x = +c.dataset.x;
              if (x === it.a) c.classList.add(got === it.a ? "right" : "missed");
              else if (x === got) c.classList.add("wrong");
            });
            row.classList.add(got === it.a ? "row-ok" : "row-bad");
            if (got === it.a) right++;
          });
          api.finish(right / s.items.length);
        },
      };
    },

    pairs(s, body, api) {
      const left = shuffle(s.pairs.map((p, j) => ({ t: p[0], j })));
      const right = shuffleNot(s.pairs.map((p, j) => ({ t: p[1], j })));
      let sel = null,
        miss = 0,
        made = 0;
      body.innerHTML = `<p class="lp-hint">${esc(L("pairsHint"))}</p><div class="lp-pairs"><div class="lp-col l">${left.map((x) => `<button class="lp-pc" data-side="l" data-j="${x.j}">${P(x.t)}</button>`).join("")}</div><div class="lp-col r">${right.map((x) => `<button class="lp-pc" data-side="r" data-j="${x.j}">${P(x.t)}</button>`).join("")}</div></div>`;
      api.setBtn(L("allPairs"));
      const tap = (b) => {
        if (!b || b.classList.contains("paired") || body.classList.contains("locked")) return;
        if (!sel || sel.dataset.side === b.dataset.side) {
          body.querySelectorAll(".lp-pc.sel").forEach((x) => x.classList.remove("sel"));
          sel = b;
          b.classList.add("sel");
          return;
        }
        if (sel.dataset.j === b.dataset.j) {
          made++;
          const n = made;
          [sel, b].forEach((x) => {
            x.classList.remove("sel");
            x.classList.add("paired");
            x.dataset.n = n;
          });
          sel = null;
          if (made === s.pairs.length) setTimeout(() => api.finish(Math.max(0, 1 - miss / s.pairs.length)), 250);
        } else {
          miss++;
          const a = sel;
          [a, b].forEach((x) => x.classList.add("nope"));
          setTimeout(() => [a, b].forEach((x) => x.classList.remove("nope", "sel")), 450);
          sel = null;
        }
      };
      body.addEventListener("click", (e) => tap(e.target.closest(".lp-pc")));
      return { check() {} };
    },

    order(s, body, api) {
      const pool = shuffleNot(s.items.map((t, j) => ({ t, j })));
      const placed = [];
      const paint = () => {
        body.innerHTML = `<ol class="lp-placed">${placed.map((x, n) => `<li><button class="lp-tile in" data-j="${x.j}"><span class="n">${n + 1}</span>${P(x.t)}</button></li>`).join("")}${placed.length < s.items.length ? `<li class="lp-slot">${placed.length + 1}</li>` : ""}</ol><div class="lp-pool">${pool.map((x, n) => `<button class="lp-tile" data-j="${x.j}"><kbd>${n + 1}</kbd>${P(x.t)}</button>`).join("")}</div>`;
        api.ready(placed.length === s.items.length);
      };
      paint();
      const tap = (b) => {
        if (!b || body.classList.contains("locked")) return;
        const j = +b.dataset.j;
        if (b.classList.contains("in")) pool.push(...placed.splice(placed.findIndex((x) => x.j === j), 1));
        else placed.push(...pool.splice(pool.findIndex((x) => x.j === j), 1));
        paint();
      };
      body.addEventListener("click", (e) => tap(e.target.closest(".lp-tile")));
      return {
        key: (n) => tap(body.querySelectorAll(".lp-pool .lp-tile")[n]),
        check() {
          let right = 0;
          body.querySelectorAll(".lp-placed .lp-tile").forEach((b, n) => {
            const ok = +b.dataset.j === n;
            if (ok) right++;
            b.classList.add(ok ? "right" : "wrong");
          });
          if (right < s.items.length) body.insertAdjacentHTML("beforeend", `<div class="lp-solution"><p class="lp-small">${esc(L("wouldBe"))}</p><ol>${s.items.map((x) => `<li>${P(x)}</li>`).join("")}</ol></div>`);
          api.finish(right / s.items.length);
        },
      };
    },

    gap(s, body, api) {
      const n = s.words.length;
      const fill = Array(n).fill(null);
      const bank = shuffle([...s.words.map((w, j) => ({ w, j })), ...(s.extra || []).map((w, j) => ({ w, j: n + j }))]);
      let cur = 0;
      const paint = () => {
        const text = esc(s.text).replace(/\{(\d+)\}/g, (_, g) => {
          const f = fill[+g];
          return `<button class="lp-gapb ${f != null ? "full" : ""} ${+g === cur ? "cur" : ""}" data-g="${g}">${f != null ? P(bank.find((b) => b.j === f).w) : "&nbsp;"}</button>`;
        });
        body.innerHTML = `<p class="lp-gaptext">${math(text)}</p><div class="lp-bank">${bank.map((b, k) => `<button class="lp-chip word ${fill.includes(b.j) ? "used" : ""}" data-w="${b.j}" ${fill.includes(b.j) ? "disabled" : ""}>${k < 9 ? `<kbd>${k + 1}</kbd>` : ""}${P(b.w)}</button>`).join("")}</div>`;
        api.ready(fill.every((f) => f != null));
      };
      paint();
      const put = (w) => {
        if (!w || w.disabled || body.classList.contains("locked")) return;
        if (fill[cur] != null) cur = fill.findIndex((f) => f == null);
        if (cur < 0) return;
        fill[cur] = +w.dataset.w;
        const nx = fill.findIndex((f, k) => f == null && k > cur);
        cur = nx >= 0 ? nx : fill.findIndex((f) => f == null);
        paint();
      };
      body.addEventListener("click", (e) => {
        if (body.classList.contains("locked")) return;
        const g = e.target.closest(".lp-gapb");
        if (g) {
          const k = +g.dataset.g;
          if (fill[k] != null) fill[k] = null;
          cur = k;
          return paint();
        }
        put(e.target.closest(".word"));
      });
      return {
        key: (k) => put(body.querySelectorAll(".lp-bank .word")[k]),
        check() {
          let right = 0;
          body.querySelectorAll(".lp-gapb").forEach((b) => {
            const g = +b.dataset.g;
            const ok = fill[g] === g || bank.find((x) => x.j === fill[g])?.w === s.words[g];
            if (ok) right++;
            b.classList.add(ok ? "right" : "wrong");
            if (!ok) b.insertAdjacentHTML("afterend", `<span class="lp-fix">${P(s.words[g])}</span>`);
          });
          api.finish(right / n);
        },
      };
    },

    hunt(s, body, api) {
      const bad = s.sents.filter((x) => x.bad).length;
      const on = new Set();
      body.innerHTML = `<p class="lp-hint">${esc(L("huntHint"))} <b class="lp-cnt">0</b> / ${bad}</p><p class="lp-hunt">${s.sents.map((x, j) => `<span class="lp-sent" role="button" tabindex="0" data-j="${j}">${P(x.s)}</span>`).join(" ")}</p><div class="lp-fixes"></div>`;
      const toggle = (el) => {
        if (!el || body.classList.contains("locked")) return;
        const j = +el.dataset.j;
        on.has(j) ? on.delete(j) : on.add(j);
        el.classList.toggle("on", on.has(j));
        $(".lp-cnt", body).textContent = on.size;
        api.ready(on.size > 0);
      };
      body.addEventListener("click", (e) => toggle(e.target.closest(".lp-sent")));
      body.addEventListener("keydown", (e) => {
        const el = e.target.closest(".lp-sent");
        if (el && e.key === " ") (e.preventDefault(), toggle(el));
      });
      return {
        check() {
          let right = 0,
            wrong = 0;
          const fixes = [];
          body.querySelectorAll(".lp-sent").forEach((el) => {
            const x = s.sents[+el.dataset.j];
            const marked = on.has(+el.dataset.j);
            if (x.bad && marked) (right++, el.classList.add("right"));
            else if (x.bad) el.classList.add("missed");
            else if (marked) (wrong++, el.classList.add("wrong"));
            if (x.bad) fixes.push(`<li class="${marked ? "" : "was-missed"}"><s>${P(x.s)}</s><b>${P(x.fix)}</b></li>`);
          });
          $(".lp-fixes", body).innerHTML = `<h3>${esc(L("soRight"))}</h3><ol>${fixes.join("")}</ol>`;
          api.finish(Math.max(0, (right - wrong) / bad));
        },
      };
    },

    recall(s, body, api) {
      const found = new Set();
      let left = s.seconds,
        over = false;
      body.innerHTML = `<div class="lp-recall"><div class="lp-rtop"><input class="lp-rin" type="text" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="${esc(L("recallPlaceholder"))}"><span class="lp-clock"></span></div><div class="lp-tbar"><i></i></div><ol class="lp-slots">${s.items.map((_, j) => `<li data-j="${j}"><span>?</span></li>`).join("")}</ol><p class="lp-small lp-rinfo">${esc(L("recallInfo", s.items.length))}</p></div>`;
      api.setBtn(L("recallDone"));
      api.ready(true);
      const inp = $(".lp-rin", body);
      const tick = () => {
        $(".lp-clock", body).textContent = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`;
        $(".lp-tbar i", body).style.width = `${(left / s.seconds) * 100}%`;
      };
      tick();
      const tryWord = () => {
        const v = norm(inp.value);
        if (v.length < 3) return false;
        for (let j = 0; j < s.items.length; j++) {
          if (found.has(j)) continue;
          if (s.items[j].keys.some((k) => v.includes(norm(k)))) {
            found.add(j);
            const li = body.querySelector(`.lp-slots li[data-j="${j}"]`);
            li.classList.add("hit");
            li.innerHTML = `<span>${P(s.items[j].name)}</span>`;
            inp.value = "";
            if (found.size === s.items.length) end();
            return true;
          }
        }
        return false;
      };
      inp.addEventListener("input", tryWord);
      inp.addEventListener("keydown", (e) => {
        if (e.key !== "Enter") return;
        e.preventDefault();
        e.stopPropagation();
        if (!inp.value.trim()) return end();
        if (!tryWord()) {
          inp.classList.add("nope");
          setTimeout(() => inp.classList.remove("nope"), 400);
          inp.select();
        }
      });
      const timer = setInterval(() => {
        if (document.hidden) return;
        left--;
        tick();
        if (left <= 0) end();
      }, 1000);
      api.onLeave(() => clearInterval(timer));
      setTimeout(() => inp.focus({ preventScroll: true }), 50);
      function end() {
        if (over) return;
        over = true;
        clearInterval(timer);
        inp.disabled = true;
        body.querySelectorAll(".lp-slots li:not(.hit)").forEach((li) => {
          li.classList.add("miss");
          li.innerHTML = `<span>${P(s.items[+li.dataset.j].name)}</span>`;
        });
        $(".lp-rinfo", body).textContent = L("recallEnd", found.size, s.items.length);
        api.finish(found.size / s.items.length);
      }
      return { check: end };
    },

    write(s, body, api) {
      body.innerHTML = `<textarea class="lp-wtxt" rows="5" placeholder="${esc(L("writePlaceholder"))}"></textarea><div class="lp-wsol"></div>`;
      api.setBtn(L("showSol"));
      api.ready(true);
      let shown = false;
      const ticks = new Set();
      const sol = $(".lp-wsol", body);
      const toggle = (b) => {
        if (!b || body.classList.contains("locked")) return;
        const j = +b.dataset.j;
        ticks.has(j) ? ticks.delete(j) : ticks.add(j);
        b.classList.toggle("on", ticks.has(j));
        api.setBtn(L("rate", ticks.size, s.rubric.length));
      };
      sol.addEventListener("click", (e) => toggle(e.target.closest(".lp-rb")));
      return {
        key: (n) => shown && toggle(sol.querySelectorAll(".lp-rb")[n]),
        check() {
          if (!shown) {
            shown = true;
            $(".lp-wtxt", body).readOnly = true;
            sol.innerHTML = `<div class="lp-model"><p class="lp-small">${esc(L("model"))}</p><p>${R(s.model)}</p></div><p class="lp-small">${esc(L("rubricQ"))}</p><div class="lp-rubric">${s.rubric.map((r, j) => `<button class="lp-rb" data-j="${j}"><i></i>${P(r)}</button>`).join("")}</div>`;
            api.setBtn(L("rate", 0, s.rubric.length));
            requestAnimationFrame(() => sol.scrollIntoView({ block: "start", behavior: "smooth" }));
            return;
          }
          api.finish(ticks.size / s.rubric.length);
        },
      };
    },
  };

  // ---------------------------------------------------------------- keys on the Mac
  const onKey = (e) => {
    if (!root.isConnected || e.metaKey || e.ctrlKey || e.altKey) return;
    const typing = e.target.closest && e.target.closest("textarea, input");
    if (e.key === "Escape") {
      if (view.name !== "home") {
        e.preventDefault();
        go({ name: "home" });
      }
      return;
    }
    if (e.key === "Enter" && !typing) {
      const btn = $("[data-act]") || $("[data-next]");
      if (btn && !btn.disabled) {
        e.preventDefault();
        btn.click();
      }
      return;
    }
    if (typing || !current || current.finished) return;
    if (/^[1-9]$/.test(e.key) && current.ui.key) {
      e.preventDefault();
      current.ui.key(Number(e.key) - 1);
    }
  };
  document.addEventListener("keydown", onKey);

  draw();
  return {
    destroy() {
      if (cleanup) cleanup();
      clearInterval(clock);
      clearTimeout(toastT);
      document.removeEventListener("keydown", onKey);
      root.removeEventListener("click", onClick);
      ACTS.forEach((e) => root.removeEventListener(e, act, true));
      // what is not saved yet goes now
      if (saveT) {
        clearTimeout(saveT);
        opts.save(JSON.parse(JSON.stringify(S)));
      }
    },
    state: () => S,
    go: (v) => go(v),
    step: (rid, i) => byId(rid) && go({ name: "step", r: byId(rid), i, mode: rid === "mock" ? "mock" : "round" }),
    intro: (rid) => byId(rid)?.intro && go({ name: "intro", r: byId(rid) }),
    // for the test scripts: the step (or the explanation) on screen
    current: () =>
      view.name === "step" ? { rid: view.r.id, i: view.i, mode: view.mode, s: view.r.steps[view.i] } : view.name === "intro" ? { view: "intro", rid: view.r.id, back: Boolean(view.back) } : { view: view.name },
  };
}

// ------------------------------------------------------------------ the view in the window

/** The learning path of an exam, with the book beside it when a step points to a page. */
export function Learn({ exam, run, app, book, setBook }) {
  const box = useRef(null);
  const player = useRef(null);
  const [split] = useState(0.5);
  const latest = useRef(exam);
  latest.current = exam;
  const running = useRef(run);
  running.current = run;

  useEffect(() => {
    document.body.classList.add("learning");
    return () => document.body.classList.remove("learning");
  }, []);

  useEffect(() => {
    if (!exam.course || !box.current) return;
    player.current = mountPlayer(box.current, {
      course: exam.course,
      learn: exam.learn,
      scale: exam.scale,
      date: dateText(exam.date),
      examName: exam.name,
      undo: Boolean(exam.courseUndo),
      save: (learn) =>
        api.saveLearn(exam.id, learn).then(
          () => app.putExam({ ...latest.current, learn }),
          () => {},
        ),
      openBook: (src) => setBook({ material: src.material, page: src.page, jump: Date.now() }),
      bookable: (src) => {
        const m = materialOf(latest.current, src.material);
        return Boolean(m && !m.missing && m.type !== "text" && m.hash);
      },
      pageText: (src) => {
        const m = materialOf(exam, src.material);
        return t("lp_inBook", m ? printed(m, src.page) : src.page);
      },
      rebuild: () => build(),
      undoCourse: () => api.undoCourse(exam.id).then(app.putExam, app.fail),
      addIntros: () =>
        api.addIntros(exam.id).then(app.putExam, (err) => {
          if (errorCode(err) !== "cancelled") app.fail(err);
          throw err;
        }),
      busy: () => Boolean(running.current),
    });
    window.__learn = player.current; // for the test scripts
    return () => {
      player.current && player.current.destroy();
      player.current = null;
    };
  }, [exam.id, courseKey(exam.course)]);

  const build = () => api.buildCourse(exam.id).then(app.putExam, (err) => errorText(err) && app.fail(err));
  const m = book && materialOf(exam, book.material);
  const showBook = m && !m.missing;
  const building = run && run.kind === "course";

  if (!exam.course) {
    return html`<main class="lp-wrap"><div class="lp-main"><div class="lp">
      <section class="lp-hero lp-build">
        <p class="lp-kicker">${t("lp_kicker", dateText(exam.date))}</p>
        <h1>${t("lp_buildTitle")}</h1>
        <p class="lp-lead">${t("lp_buildText")}</p>
        ${run
          ? html`<${RunNote} run=${run} onCancel=${() => api.cancel(exam.id)} />`
          : html`<div class="lp-cta">
              <button class="lp-btn primary big" id="buildCourse" disabled=${!exam.strategy} onClick=${build}>${t("lp_buildBtn")}<span>${t("lp_buildSub")}</span></button>
              ${exam.strategy && html`<button class="lp-btn" onClick=${() => app.nav({ name: "exam", id: exam.id, plan: true })}>${t("lp_toPlan")}</button>`}
            </div>`}
      </section>
    </div></div></main>`;
  }

  return html`<main class=${"lp-wrap" + (showBook ? " with-book" : "")} style=${{ "--split": split }}>
    <div class="lp-main">
      ${building && html`<div class="lp-running"><${RunNote} run=${run} onCancel=${() => api.cancel(exam.id)} /></div>`}
      <div class="lp" ref=${box}></div>
    </div>
    ${showBook &&
    html`<aside class="lp-side">
      <button class="lp-x lp-closebook" aria-label=${t("lp_closeBook")} onClick=${() => setBook(null)}>✕</button>
      <${Book} material=${m} page=${book.page} jump=${book.jump} onPage=${(page) => setBook({ ...book, page })} />
    </aside>`}
  </main>`;
}

/** The same course gives the same key (the window gets a new copy of it after every reload). */
function courseKey(c) {
  if (!c) return "";
  const intros = c.rounds.filter((r) => r.intro).length; // 0.8.1: explanations added to the same course
  return `${c.id || `${c.made || ""}|${c.model || ""}|${c.rounds.map((r) => r.id + r.steps.length).join(",")}|${c.mock ? c.mock.steps.length : 0}`}|${intros}`;
}

function dateText(iso) {
  const d = new Date(iso + "T12:00:00");
  return new Intl.DateTimeFormat(lang() === "de" ? "de-CH" : "en-GB", { weekday: "short", day: "numeric", month: lang() === "de" ? "numeric" : "short" }).format(d);
}
