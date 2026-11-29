// 0.7 (builder A): a topic's theory in small steps. One bite at a time: «In short», 2 to 4
// sentences on one thing with its terms marked (in a bilingual exam the second language below),
// then straight away a quick question or two and the book's exercise that practises it. The
// whole summary stays one link away, to repeat.
import { html, useState, Icon, materialOf, printed } from "./bits.js";
import { t } from "./i18n.js";
import { Rich } from "./rich.js";

const api = window.aced;

/** The text with its terms marked: each term's first appearance becomes a highlighted span. */
export function Marked({ text, terms }) {
  const list = (terms || []).map((x) => (typeof x === "string" ? x : x.term)).filter((x) => x && x.length >= 2);
  if (!list.length) return html`<${Rich} text=${text} />`;
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`(${list.map(esc).sort((a, b) => b.length - a.length).join("|")})`, "i");
  const out = [];
  let rest = text;
  const used = new Set();
  for (let i = 0; i < 12 && rest; i++) {
    const m = re.exec(rest);
    if (!m || used.has(m[1].toLowerCase())) {
      out.push(html`<${Rich} text=${rest} />`);
      rest = "";
      break;
    }
    used.add(m[1].toLowerCase());
    if (m.index) out.push(html`<${Rich} text=${rest.slice(0, m.index)} />`);
    out.push(html`<span class="term">${m[1]}</span>`);
    rest = rest.slice(m.index + m[1].length);
  }
  if (rest) out.push(html`<${Rich} text=${rest} />`);
  return out;
}

/** One quick question: typed and checked on this Mac (either language), else compared. */
function Check({ check, n }) {
  const [typed, setTyped] = useState("");
  const [verdict, setVerdict] = useState(null); // "right" | "unsure" | "own-right" | "own-wrong"
  const run = () =>
    typed.trim() &&
    api.checkWords(typed, { accept: [check.answer, ...(check.accept || [])], keys: check.keys || [] }).then(
      (v) => setVerdict(v),
      () => setVerdict("unsure"),
    );
  const tone = verdict === "right" || verdict === "own-right" ? "right" : verdict === "own-wrong" ? "wrong" : verdict ? "judge" : "";
  return html`<div class="bite-check" data-check=${n}>
    <p class="q"><${Rich} text=${check.question} />${check.second && html`<br /><span class="en"><${Rich} text=${check.second} /></span>`}</p>
    <div class=${"ans-wrap " + tone}>
      <input class="ans" value=${typed} maxlength="400" aria-label=${t("biteAnswer")} placeholder=${t("partPlaceholder_text")} onInput=${(e) => (setTyped(e.target.value), verdict === "unsure" && setVerdict(null))} onKeyDown=${(e) => e.key === "Enter" && run()} />
      ${tone === "right" && html`<span class="ok"><${Icon} name="check" size=${16} /></span>`}
      ${!verdict && html`<button class="btn plain" disabled=${!typed.trim()} onClick=${run}>${t("checkResult")}</button>`}
    </div>
    ${verdict &&
    verdict !== "right" &&
    html`<p class=${"cmp " + tone}>
      <span>${t("biteAnswerIs")} <b class="bk"><${Rich} text=${check.answer} /></b></span>
      ${verdict === "unsure" &&
      html`<span class="push">
        <button class="mini-btn" onClick=${() => setVerdict("own-right")}>${t("partSameMeaning")}</button>
        <button class="mini-btn" onClick=${() => setVerdict("own-wrong")}>${t("partNotQuite")}</button>
      </span>`}
    </p>`}
  </div>`;
}

/**
 * The bites of `topic`. `practise(labels)` opens the book's exercises with these labels in the
 * app; `repeat()` shows the whole summary; `finish()` ticks the step off after the last bite.
 */
export function Bites({ exam, topic, show, practise, repeat, finish, done }) {
  const bites = topic.summary.bites;
  const [at, setAt] = useState(0);
  const b = bites[Math.min(at, bites.length - 1)];
  const m = b.material && materialOf(exam, b.material);
  const last = at >= bites.length - 1;
  return html`<div class="bites" data-bite=${at}>
    <div class="step-lane" aria-label=${t("biteOf", at + 1, bites.length)}>
      <div class="segs">${bites.map((_, i) => html`<i class=${i < at ? "done" : i === at ? "now" : ""}></i>`)}</div>
    </div>
    <div class="bite">
      <div class="bite-head">
        ${t("inShort")}${b.title && html` · ${b.title}`}
        ${m && html`<small><button class="page-link" onClick=${() => show(b.material, b.page)}>${t("fromPage", t("page", printed(m, b.page)))}</button></small>`}
        <small class="bite-done num">${t("biteOf", at + 1, bites.length)}</small>
      </div>
      <p><${Marked} text=${b.text} terms=${b.terms} /></p>
      ${b.second && html`<p class="en"><${Marked} text=${b.second} terms=${(b.terms || []).map((x) => x.second)} /></p>`}
    </div>
    ${b.checks.map((c, i) => html`<${Check} key=${at + ":" + i} check=${c} n=${i} />`)}
    ${b.exercises.length > 0 && practise && html`<button class="page-link task-source" onClick=${() => practise(b.exercises)}>${t("bitePractise", b.exercises.join(", "))}</button>`}
    <div class="task-foot">
      ${!last && html`<button class="btn primary" id="biteNext" onClick=${() => setAt(at + 1)}>${t("gotIt")}</button>`}
      ${last && !done && html`<button class="btn primary" id="bitesDone" onClick=${finish}>${t("gotIt")}</button>`}
      ${at > 0 && html`<button class="btn plain" onClick=${() => setAt(at - 1)}>${t("previous")}</button>`}
      <button class="btn plain" id="bitesRepeat" onClick=${repeat}>${t("biteRepeat")}</button>
    </div>
  </div>`;
}
