// 0.7: a book exercise with sub-questions, in the app: the case as printed, then one answer field
// per part (a, b, c and nested 1), 2), 3)): multi-line where a reason or two answers are asked, a
// number with its unit for a calculation. «Type my answers» checks each part; «Solved on paper»
// shows each part's solution to compare, and the person says «stimmt» or «stimmt nicht». A wrong
// part comes back the next day.
import { html, useState, Icon, Segmented } from "./bits.js";
import { t } from "./i18n.js";
import { Rich } from "./rich.js";

const api = window.aced;

/** Where a part's solution comes from, for its label. */
const sourceLabel = (p) => (p.checked === "book" ? t("partFromBook") : p.checked === "file" ? t("partFromFile") : t("partFromAi"));

/** One part's answer field. */
function Field({ part, value, onInput, done }) {
  if (part.kind === "choice")
    return html`<div class="choices part-choices" role="radiogroup" aria-label=${t("partAnswer", part.label)}>
      ${part.choices.map(
        (c, k) => html`<button class="choice" role="radio" disabled=${done} aria-checked=${String(value === k)} onClick=${() => onInput(k)}><i class="dot"></i><span><${Rich} text=${c} /></span></button>`,
      )}
    </div>`;
  if (part.kind === "long")
    return html`<textarea class="ans lines" rows="3" maxlength="2000" readonly=${done} aria-label=${t("partAnswer", part.label)} placeholder=${t("partPlaceholder_long")} value=${value || ""} onInput=${(e) => onInput(e.target.value)}></textarea>`;
  return html`<span class=${"ans-field" + (part.kind === "number" ? " num" : "")}>
    <input
      class="ans"
      value=${value || ""}
      readonly=${done}
      maxlength="400"
      spellcheck=${part.kind !== "number"}
      autocomplete="off"
      inputmode=${part.kind === "number" ? "decimal" : "text"}
      aria-label=${t("partAnswer", part.label)}
      placeholder=${t(part.kind === "number" ? "partPlaceholder_number" : "partPlaceholder_text")}
      onInput=${(e) => onInput(e.target.value)}
    />${part.kind === "number" && part.unit && html`<span class="unit">${part.unit}</span>`}
  </span>`;
}

/** The comparison under a part: its solution, and what follows from the check. */
function Compare({ part, state, paper, judge, busy }) {
  const solution = part.kind === "choice" && part.correct >= 0 ? part.choices[part.correct] : part.solution || part.answer;
  const v = state.verdict;
  const tone = v === "right" ? "right" : v === "wrong" ? "wrong" : "judge";
  if (!(paper || state.solution || v === "wrong" || v === "unsure")) return null;
  return html`<p class=${"cmp " + tone}>
    <span>${sourceLabel(part)} <b class="bk"><${Rich} text=${solution} /></b>${state.note ? html` <small>${state.note}</small>` : ""}</span>
    ${v === "wrong"
      ? html`<span class="push">${t("partBackTomorrow")}</span>`
      : v !== "right" &&
        html`<span class="push">
          <button class="mini-btn" disabled=${busy} onClick=${() => judge(true)}>${t(paper || part.kind === "number" || part.kind === "choice" ? "partSame" : "partSameMeaning")}</button>
          <button class="mini-btn" disabled=${busy} onClick=${() => judge(false)}>${t("partNotQuite")}</button>
        </span>`}
  </p>`;
}

/** A part's line: label, question, field, and its comparison. */
function Part({ part, nested, value, state, paper, type, judge, busy }) {
  const v = state.verdict;
  const done = v === "right" || v === "wrong";
  return html`<div class=${nested ? "sub-row" : "part-row"} data-part=${part.key}>
    <span class="lab">${part.label ? part.label + ")" : ""}</span>
    <span class="q"><${Rich} text=${part.prompt} /></span>
    ${!paper &&
    html`<div class=${"ans-wrap " + (v === "right" ? "right" : v === "wrong" ? "wrong" : v === "unsure" ? "judge" : "")}>
      <${Field} part=${part} value=${value} onInput=${type} done=${done} />
      ${v === "right" && html`<span class="ok"><${Icon} name="check" size=${16} /></span>`}
      ${v === "wrong" && html`<span class="no"><${Icon} name="x" size=${16} /></span>`}
    </div>`}
    <${Compare} part=${part} state=${state} paper=${paper} judge=${judge} busy=${busy} />
  </div>`;
}

/** The parts grouped as printed: a) with 1), 2), 3) under it, then b), c) … */
function groups(parts) {
  const out = [];
  for (const p of parts) {
    const last = out[out.length - 1];
    if (p.group && last && last.group === p.group) last.parts.push(p);
    else out.push({ group: p.group, prompt: p.groupPrompt, parts: [p] });
  }
  return out;
}

/**
 * The parts of `task` (of type "parts") in the step view. `only`: the keys to show (a repetition
 * brings back only the parts that were wrong).
 */
export function Parts({ exam, task, only, app }) {
  const shown = only && only.length ? task.parts.filter((p) => only.includes(p.key)) : task.parts;
  const stored = ((exam.taskResults || {})[task.id] || {}).parts || {};
  const [paper, setPaper] = useState(false);
  // What was typed and how it was marked last time, shown again when the exercise is reopened.
  const [typed, setTyped] = useState(() => Object.fromEntries(Object.entries(stored).filter(([, r]) => r && r.typed !== undefined).map(([k, r]) => [k, r.typed])));
  const [seen, setSeen] = useState(() =>
    Object.fromEntries(
      Object.entries(stored)
        .filter(([, r]) => r && r.typed !== undefined)
        .map(([k, r]) => [k, { verdict: r.right ? "right" : r.own === false || r.ai === false || (r.tries > 0 && !r.seen) ? "wrong" : "unsure" }]),
    ),
  ); // key -> { verdict, solution, note }
  const [busy, setBusy] = useState(false);
  const [wide, setWide] = useState(false);
  const mark = (patch) => setSeen((old) => Object.fromEntries([...Object.entries(old), ...Object.entries(patch).map(([k, v]) => [k, { ...(old[k] || {}), ...v }])]));
  const type = (key) => (v) => {
    setTyped((old) => ({ ...old, [key]: v }));
    if (seen[key] && seen[key].verdict === "unsure") mark({ [key]: { verdict: null } });
  };
  const filled = shown.filter((p) => {
    const v = typed[p.key];
    return p.kind === "choice" ? Number.isInteger(v) : String(v || "").trim() !== "";
  });
  const open = shown.filter((p) => !["right", "wrong"].includes((seen[p.key] || {}).verdict));
  const words = shown.filter((p) => (seen[p.key] || {}).verdict === "unsure" && p.kind !== "choice" && String(typed[p.key] || "").trim());
  const done = (res) => {
    app.putExam(res.exam);
    mark(Object.fromEntries(Object.entries(res.parts).map(([k, v]) => [k, v])));
  };
  const check = () => {
    const send = Object.fromEntries(filled.filter((p) => open.includes(p)).map((p) => [p.key, typed[p.key]]));
    if (!Object.keys(send).length || busy) return;
    setBusy(true);
    api.checkParts(exam.id, task.id, send, false).then(done, app.fail).finally(() => setBusy(false));
  };
  const askAi = () => {
    if (!words.length || busy) return;
    setBusy(true);
    api
      .markParts(exam.id, task.id, Object.fromEntries(words.map((p) => [p.key, typed[p.key]])))
      .then(done, app.fail)
      .finally(() => setBusy(false));
  };
  const judge = (key) => (right) => {
    setBusy(true);
    api
      .judgePart(exam.id, task.id, key, right)
      .then((res) => (app.putExam(res.exam), mark({ [key]: { verdict: right ? "right" : "wrong" } })), app.fail)
      .finally(() => setBusy(false));
  };
  const count = { right: 0, wrong: 0, judge: 0, open: 0 };
  for (const p of shown) {
    const v = (seen[p.key] || {}).verdict || (stored[p.key] && (stored[p.key].right ? "right" : null));
    if (v === "right") count.right++;
    else if (v === "wrong") count.wrong++;
    else if (v === "unsure") count.judge++;
    else count.open++;
  }
  const long = task.prompt.length > 420;
  return html`<div class="task-card parts-card">
    ${task.prompt &&
    html`<div class="case"><p class=${long && !wide ? "clamp" : ""}><${Rich} text=${task.prompt} /></p></div>
      ${long && !wide && html`<button class="case-more" onClick=${() => setWide(true)}>${t("wholeCase")}</button>`}`}
    <${Segmented}
      value=${paper ? "paper" : "type"}
      label=${t("partsMode")}
      options=${[
        ["type", t("partsTyped")],
        ["paper", t("partsPaper")],
      ]}
      onChange=${(id) => setPaper(id === "paper")}
    />
    <ol class="parts">
      ${groups(shown).map((g) =>
        g.group
          ? html`<li class="part">
              <span class="lab">${g.group})</span><span class="q"><${Rich} text=${g.prompt || ""} /></span>
              <div class="sub">
                ${g.parts.map((p) => html`<${Part} part=${p} nested=${true} value=${typed[p.key]} state=${seen[p.key] || {}} paper=${paper} type=${type(p.key)} judge=${judge(p.key)} busy=${busy} />`)}
              </div>
            </li>`
          : g.parts.map((p) => html`<li class="part"><${Part} part=${p} nested=${false} value=${typed[p.key]} state=${seen[p.key] || {}} paper=${paper} type=${type(p.key)} judge=${judge(p.key)} busy=${busy} /></li>`),
      )}
    </ol>
    <div class="task-foot">
      ${!paper && html`<button class="btn primary" id="checkParts" disabled=${!filled.some((p) => open.includes(p)) || busy} onClick=${check}>${t("checkResult")}</button>`}
      ${!paper && words.length > 0 && html`<button class="btn plain" id="markParts" disabled=${busy} onClick=${askAi}>${t("partsAskAi")}</button>`}
      ${!paper && html`<button class="btn plain" id="partsSolutions" onClick=${() => mark(Object.fromEntries(shown.map((p) => [p.key, { solution: true }])))}>${t("partsSolutions")}</button>`}
      <span class="score num">${t("partsScore", count.right, count.wrong, count.judge, count.open)}</span>
    </div>
  </div>`;
}
