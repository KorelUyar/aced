// The final exam of 0.7 (a set with `v: 2`): built like a real test. Cases with sub-questions,
// matching, true or false with a reason, a calculation, short answers and now and then a
// multiple choice; the text in German and English together where the material has both, and
// an answer in either language counts. Beside it: the list of this exam with its points.
// Afterwards: what was right, the expected answers, and for answers in words that the AI was
// unsure about (or that were handed in offline) the person's own "right" / "not right".
import { html, useState, useEffect, useRef, Icon, RunNote, grade } from "./bits.js";
import { t, errorCode } from "./i18n.js";
import { Rich } from "./rich.js";
import { Problem } from "./claude.js";

const api = window.aced;

/** The questions in their groups (a case is one group of parts), in order. */
function groupsOf(questions) {
  const out = [];
  for (const q of questions) {
    const last = out[out.length - 1];
    if (last && last.id === q.group) last.items.push(q);
    else out.push({ id: q.group, kind: q.kind, items: [q] });
  }
  return out.map((g) => ({ ...g, points: g.items.reduce((s, q) => s + q.points, 0) }));
}

function filled(q, v) {
  if (q.type === "choice") return Number.isInteger(v);
  if (q.type === "match") return Array.isArray(v) && v.some((x) => x >= 0);
  if (q.type === "truefalse") return Boolean(v && (v.truth === true || v.truth === false));
  return typeof v === "string" && v.trim() !== "";
}

/** Text in the first language, and the same in the second one under it. */
const Two = ({ a, b, cls = "", tail = null }) => html`<span class=${"two " + cls}><span class="one"><${Rich} text=${a || ""} />${tail}</span>${b && html`<span class="second"><${Rich} text=${b} /></span>`}</span>`;

export function ExamSet({ exam, set, setSet, run, app, toPlan, toSettings, another }) {
  const [typed, setTyped] = useState(set.draft || {});
  const [problem, setProblem] = useState(null);
  const [sure, setSure] = useState(false);
  const [sending, setSending] = useState(false);
  const here = useRef(true);
  const saver = useRef(null);
  const latest = useRef(set.draft || {});
  const top = useRef(null);
  useEffect(
    () => () => {
      here.current = false;
      clearTimeout(saver.current);
    },
    [],
  );
  useEffect(() => {
    if (set.result && top.current) top.current.focus();
  }, [set.result]);

  const answer = (id, value) => {
    latest.current = { ...latest.current, [id]: value };
    setTyped(latest.current);
    setSure(false);
    clearTimeout(saver.current);
    saver.current = setTimeout(() => api.saveDraft(exam.id, set.key, latest.current).catch(() => {}), 500);
  };
  const handIn = (options) => {
    const self = Boolean(options && options.self);
    const empty = set.questions.filter((q) => !filled(q, typed[q.id])).length;
    if (empty && !sure && !self) return setSure(true);
    clearTimeout(saver.current);
    setProblem(null);
    setSending(true);
    api
      .submitSet(exam.id, set.key, latest.current, self ? { self: true } : undefined)
      .then(
        (out) => {
          app.putExam(out.exam);
          if (here.current) setSet(out.set);
        },
        (err) => here.current && errorCode(err) !== "cancelled" && setProblem(err),
      )
      .finally(() => here.current && setSending(false));
  };
  const after = (p) =>
    p.then((out) => {
      app.putExam(out.exam);
      setSet(out.set);
    }, app.fail);

  const groups = groupsOf(set.questions);
  const mix = ["case", "match", "truefalse", "calc", "short", "choice"].filter((k) => set.mix && set.mix[k]);
  const head = html`<header class="set-head">
    <button class="bar-btn back-to" onClick=${toPlan}><${Icon} name="back" /><span>${exam.name}</span></button>
    <h1 ref=${top} tabindex="-1">${t("finalExam")}</h1>
    ${!set.result &&
    html`<p class="muted">${t("examLead", set.attempt, set.minutes, set.points)}${set.langs && set.langs.length === 2 ? " " + t("examBoth") : ""}</p>
      <div class="mix">${mix.map((k) => html`<span>${t("examMix_" + k, set.mix[k])}</span>`)}</div>`}
  </header>`;

  const rail = html`<aside class="rail" aria-label=${t("examThis")}>
    <h3>${t("examThis")}</h3>
    <ol>
      ${groups.map((g, i) => {
        const done = set.result ? null : g.items.every((q) => filled(q, typed[q.id]));
        const got = set.result ? g.items.reduce((s, q) => s + (set.result.marks[q.id] ? set.result.marks[q.id].points : 0), 0) : null;
        return html`<li class=${done ? "done" : ""}>
          <a href=${"#g" + i} onClick=${(e) => {
            e.preventDefault();
            const el = document.getElementById("g" + i);
            if (el) el.scrollIntoView({ behavior: "smooth", block: "start" });
          }}><span class="n">${i + 1}</span><span>${t("kind_" + g.kind)}</span><span class="p">${got === null ? g.points : `${got}/${g.points}`}</span></a>
        </li>`;
      })}
    </ol>
    <div class="total"><span>${t("examPoints")}</span><b>${set.result ? `${set.result.points}/${set.result.max}` : set.points}</b></div>
    <small>${t("examHow")}</small>
  </aside>`;

  if (set.result) {
    const r = set.result;
    const reached = exam.scale === "de" ? r.grade <= exam.target : r.grade >= exam.target;
    const open = set.questions.filter((q) => r.marks[q.id] && r.marks[q.id].open).length;
    return html`<div class="exam-wrap set view">
      <main>
        ${head}
        <section class="result-head">
          <div class="percent" role="img" aria-label=${t("gradeEstimate", grade(exam.scale, r.grade))}><b>${grade(exam.scale, r.grade)}</b></div>
          <div>
            <p class="result-line">${t("resultPoints", r.points, r.max)}</p>
            <p class="muted">${t(reached ? "resultReached" : "resultBelow", grade(exam.scale, exam.target))}</p>
          </div>
        </section>
        ${Object.keys(r.topics || {}).length > 1 &&
        html`<ul class="result-topics">
          ${Object.entries(r.topics).map(
            ([id, x]) => html`<li class=${r.weak.includes(id) ? "weak" : ""}>
              <span>${set.topics[id]}</span><span class="num">${x.points}/${x.max}</span>
              ${r.weak.includes(id) && html`<small>${t("backOnList")}</small>`}
            </li>`,
          )}
        </ul>`}
        ${open ? html`<p class="hint" role="status" id="openNote">${t("examOpen", open)}</p>` : html`<p class="hint">${t("resultEstimate")}</p>`}
        <ol class="questions">
          ${groups.map((g, i) => html`<${Group} g=${g} i=${i} set=${set} typed=${r.typed} done=${true} judge=${(qid, right) => after(api.judge(exam.id, set.key, qid, right))} overrule=${(qid) => after(api.overrule(exam.id, set.key, qid))} />`)}
        </ol>
        <footer class="set-foot">
          <div class="row-end">
            ${another && html`<button class="btn plain" id="another" onClick=${another}>${t("finalAnother")}</button>`}
            <button class="btn primary big" id="toPlan" onClick=${toPlan}>${t("backToPlan")}</button>
          </div>
        </footer>
      </main>
      ${rail}
    </div>`;
  }

  const count = set.questions.length;
  const done = set.questions.filter((q) => filled(q, typed[q.id])).length;
  return html`<div class="exam-wrap set view">
    <main>
      ${head}
      <ol class="questions">
        ${groups.map((g, i) => html`<${Group} g=${g} i=${i} set=${set} typed=${typed} answer=${answer} />`)}
      </ol>
      <footer class="set-foot">
        ${problem &&
        html`<${Problem} error=${problem} onRetry=${() => handIn()} toSettings=${toSettings} />
          <div class="row-start"><button class="btn plain" id="selfCheck" onClick=${() => handIn({ self: true })}>${t("examSelf")}</button></div>`}
        ${sending && run && html`<${RunNote} run=${run} onCancel=${() => api.cancel(exam.id)} />`}
        ${sure && !sending && html`<p class="hint" role="status">${t("handInSure", count - done)}</p>`}
        <div class="row-end">
          <span class="muted">${t("answered", done, count)}</span>
          <button class="btn primary big" id="handIn" disabled=${sending} onClick=${() => handIn()}>${t(sure ? "handInAnyway" : "handIn")}</button>
        </div>
      </footer>
    </main>
    ${rail}
  </div>`;
}

/** One question of the test: a case with its parts, or a single question. */
function Group({ g, i, set, typed, answer, done, judge, overrule }) {
  const first = g.items[0];
  const marks = done ? set.result.marks : null;
  const got = marks ? g.items.reduce((s, q) => s + (marks[q.id] ? marks[q.id].points : 0), 0) : 0;
  const verdict = marks ? (got >= g.points ? "right" : got > 0 ? "partly" : "wrong") : "";
  return html`<li class=${"question-card" + (done ? " marked " + verdict : "")} id=${"g" + i} data-kind=${g.kind}>
    <div class="q-head">
      <span class="q-n num">${i + 1}</span><span class="q-type">${t("kind_" + g.kind)}</span>
      <span class="q-points num">${marks ? `${got}/${g.points}` : t("points", g.points)}</span>
    </div>
    ${g.kind === "case"
      ? html`<div class="case"><${Two} a=${first.context} b=${first.context2} /></div>
          <ol class="parts">
            ${g.items.map(
              (q) => html`<li class="part" data-question=${q.id}>
                <span class="lab">${q.label}</span>
                <span class="q"><${Two} a=${q.prompt} b=${q.prompt2} tail=${html`<span class="pts">${t("pointsShort", q.points)}</span>`} /></span>
                ${q.type === "number" ? html`<${NumberField} q=${q} value=${typed[q.id]} answer=${answer} done=${done} />` : html`<${Words} q=${q} value=${typed[q.id]} answer=${answer} done=${done} lines=${true} />`}
                ${done && html`<${Marked} q=${q} m=${marks[q.id]} has=${filled(q, typed[q.id])} judge=${judge} overrule=${overrule} />`}
              </li>`,
            )}
          </ol>`
      : html`<p class="q-prompt"><${Two} a=${first.prompt} b=${first.prompt2} /></p>
          <div data-question=${first.id}>
            <${Single} q=${first} value=${typed[first.id]} way=${typed[first.id + "#way"]} answer=${answer} done=${done} />
            ${done && html`<${Marked} q=${first} m=${marks[first.id]} has=${filled(first, typed[first.id])} judge=${judge} overrule=${overrule} />`}
          </div>`}
  </li>`;
}

function Words({ q, value, answer, done, lines }) {
  return html`<textarea
    class=${"ans" + (lines ? " lines" : "")}
    rows=${lines ? 2 : 1}
    value=${value || ""}
    readonly=${done}
    maxlength="2000"
    spellcheck=${true}
    aria-label=${q.prompt}
    onInput=${(e) => answer(q.id, e.target.value)}
  ></textarea>`;
}

function NumberField({ q, value, answer, done }) {
  return html`<label class="result-field">
    <span>${t("resultLabel")}</span>
    <input class="field" value=${value || ""} readonly=${done} inputmode="decimal" spellcheck=${false} autocomplete="off" maxlength="200" aria-label=${q.prompt} onInput=${(e) => answer(q.id, e.target.value)} />
    ${q.unit && html`<span class="unit">${q.unit}</span>`}
  </label>`;
}

function Single({ q, value, way, answer, done }) {
  if (q.type === "choice")
    return html`<div class="choices opts" role="radiogroup" aria-label=${q.prompt}>
      ${q.choices.map(
        (c, k) => html`<button class="choice" role="radio" aria-checked=${String(value === k)} disabled=${done} onClick=${() => answer(q.id, k)}>
          <i class="dot"></i><${Two} a=${c} b=${(q.choices2 || [])[k]} />
        </button>`,
      )}
    </div>`;
  if (q.type === "match") {
    const v = Array.isArray(value) ? value : q.pairs.map(() => -1);
    return html`<div class="match">
      ${q.pairs.map(
        (p, k) => html`<div class="match-row">
          <${Two} a=${p.text} b=${p.text2} />
          <select class=${"select" + (v[k] >= 0 ? " chosen" : "")} disabled=${done} value=${String(v[k])} aria-label=${p.text} onChange=${(e) => answer(q.id, v.map((x, j) => (j === k ? Number(e.target.value) : x)))}>
            <option value="-1">${t("examChoose")}</option>
            ${q.options.map((o, j) => html`<option value=${String(j)}>${o.text2 ? `${o.text} · ${o.text2}` : o.text}</option>`)}
          </select>
        </div>`,
      )}
    </div>`;
  }
  if (q.type === "truefalse") {
    const v = value && typeof value === "object" ? value : { truth: null, reason: "" };
    return html`<div class="tf" role="radiogroup" aria-label=${q.prompt}>
        ${[true, false].map((x) => html`<button role="radio" aria-pressed=${String(v.truth === x)} aria-checked=${String(v.truth === x)} disabled=${done} onClick=${() => answer(q.id, { ...v, truth: x })}>${t(x ? "examTrue" : "examFalse")}</button>`)}
      </div>
      <div class="reason">
        <label>${t("examReason")}</label>
        <textarea class="ans" rows="2" value=${v.reason || ""} readonly=${done} maxlength="2000" onInput=${(e) => answer(q.id, { ...v, reason: e.target.value })}></textarea>
      </div>`;
  }
  if (q.type === "number")
    return html`<div class="calc">
      <div><label>${t("examWay")}</label><textarea class="ans lines" rows="3" value=${way || ""} readonly=${done} maxlength="4000" onInput=${(e) => answer(q.id + "#way", e.target.value)}></textarea></div>
      <${NumberField} q=${q} value=${value} answer=${answer} done=${done} />
    </div>`;
  return html`<div class="short"><${Words} q=${q} value=${value} answer=${answer} done=${done} lines=${false} /></div>`;
}

/** What was given, what was expected, and who decided; an open one asks the person. */
function Marked({ q, m, has, judge, overrule }) {
  if (!m) return null;
  const verdict = m.open ? "judge" : m.points >= m.max ? "right" : m.points > 0 ? "partly" : "wrong";
  const expected =
    q.type === "choice"
      ? html`<${Two} a=${q.choices[q.correct]} b=${(q.choices2 || [])[q.correct]} />`
      : q.type === "match"
        ? html`<ul class="pairs-key">${q.pairs.map((p, k) => html`<li>${p.text} → <b>${q.options[q.key[k]].text}</b>${q.options[q.key[k]].text2 ? html` <span class="second-inline">${q.options[q.key[k]].text2}</span>` : ""}</li>`)}</ul>`
        : q.type === "truefalse"
          ? html`<span><b>${t(q.truth ? "examTrue" : "examFalse")}</b>: <${Two} a=${q.answer} b=${q.answer2} /></span>`
          : html`<${Two} a=${q.answer} b=${q.answer2} />`;
  return html`<div class=${"cmp " + verdict} data-verdict=${verdict}>
    <span class="cmp-line"><${Icon} name=${verdict === "right" ? "check" : verdict === "wrong" ? "x" : "partly"} size=${14} /><b>${m.open ? t(m.by === "self" ? "examCompare" : "examUnsure") : t("verdict_" + verdict)}</b> <span class="num">${m.points}/${m.max}</span>${!q.confirmed && verdict !== "right" ? html` <span class="unconfirmed">${t("examUnconfirmed")}</span>` : ""}</span>
    ${verdict !== "right" && html`<span class="bk">${t("expected")}: ${expected}</span>`}
    ${m.note && html`<span class="note"><${Rich} text=${m.note} /></span>`}
    ${m.by === "you" && html`<span class="note">${t("overruled")}</span>`}
    ${m.open
      ? html`<span class="push"><button class="mini-btn" data-judge="yes" onClick=${() => judge(q.id, true)}>${t("examItsRight")}</button><button class="mini-btn" data-judge="no" onClick=${() => judge(q.id, false)}>${t("examItsWrong")}</button></span>`
      : has && verdict !== "right" && q.type !== "choice" && q.type !== "match" && html`<span class="push"><button class="link overrule" onClick=${() => overrule(q.id)}>${t("wasRight")}</button></span>`}
    ${q.solution && verdict !== "right" && html`<details class="solution"><summary>${t("solution")}</summary><p><${Two} a=${q.solution} b=${q.solution2} /></p></details>`}
  </div>`;
}
