// Cards like Quizlet (0.7): the terms of the exam, each with its meaning, an example and the page
// in the book; German and English together where the material has both. Three ways: Flip
// (turn them over), Learn ("know it" / "again": missed cards come back in this round until all
// sit) and Type (the meaning is shown, the term is typed; small typos count). Works offline.
import { html, useState, useEffect, useRef, Icon, Lane, RunNote } from "./bits.js";
import { t, errorCode } from "./i18n.js";
import { Problem } from "./claude.js";

const api = window.aced;

export function Cards({ exam, run, app, toSettings }) {
  const [data, setData] = useState(null); // { deck, made, progress, round, langs, topics, materials }
  const [mode, setMode] = useState("learn");
  const [topic, setTopic] = useState(null);
  const [at, setAt] = useState(0); // Flip and Type: the card in front
  const [flipped, setFlipped] = useState(false);
  const [typed, setTyped] = useState("");
  const [checked, setChecked] = useState(null); // Type: { right, exact, term }
  const [score, setScore] = useState({ right: 0, done: 0 }); // Type, this time
  const [problem, setProblem] = useState(null);
  const here = useRef(true);
  const input = useRef(null);
  const toPlan = () => app.nav({ name: "exam", id: exam.id });

  useEffect(() => {
    api.cards(exam.id).then((d) => {
      if (!here.current) return;
      setData(d);
      if (d.round && d.round.topic) setTopic(d.round.topic);
    }, app.fail);
    return () => (here.current = false);
  }, []);

  const deck = data ? data.deck.filter((c) => !topic || c.topicId === topic) : [];
  const cards = deck.length ? deck : data ? data.deck : [];
  const byId = data ? new Map(data.deck.map((c) => [c.id, c])) : new Map();
  const round = data && data.round && (data.round.topic || null) === topic ? data.round : null;
  const card = mode === "learn" ? round && round.queue.length && byId.get(round.queue[0].id) : cards[at % Math.max(1, cards.length)];
  const plain = data && !data.deck.some((c) => c.def || c.def2);

  const learn = (what) =>
    api.learnCards(exam.id, what).then((r) => {
      setData((d) => ({ ...d, round: r.round, progress: r.progress }));
      setFlipped(false);
    }, app.fail);
  // A round is there to go on with, or a new one starts as soon as Learn is open.
  useEffect(() => {
    if (data && mode === "learn" && !round && cards.length) learn({ start: topic });
  }, [data && data.deck, mode, topic]);

  const next = (step = 1) => {
    setAt((n) => (n + step + cards.length) % Math.max(1, cards.length));
    setFlipped(false);
    setTyped("");
    setChecked(null);
  };
  const check = () => {
    if (!card) return;
    if (checked) return next();
    if (!typed.trim()) return;
    api.checkCard(exam.id, card.id, typed).then((r) => {
      setChecked(r);
      setScore((s) => ({ right: s.right + (r.right ? 1 : 0), done: s.done + 1 }));
      setData((d) => ({ ...d, progress: r.progress }));
    }, app.fail);
  };
  const write = () => {
    setProblem(null);
    api.writeCards(exam.id).then(
      (d) => here.current && setData(d),
      (err) => here.current && errorCode(err) !== "cancelled" && setProblem(err),
    );
  };

  // Keys: Space flips, the arrows move on, 1 and 2 answer in Learn, Enter checks in Type.
  useEffect(() => {
    const onKey = (e) => {
      if (e.target && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
      if (e.key === " ") {
        e.preventDefault();
        setFlipped((f) => !f);
      } else if (mode === "flip" && e.key === "ArrowRight") next(1);
      else if (mode === "flip" && e.key === "ArrowLeft") next(-1);
      else if (mode === "learn" && flipped && (e.key === "1" || e.key === "2")) learn({ knew: e.key === "2" });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
  useEffect(() => {
    if (mode === "type" && input.current) input.current.focus();
  }, [mode, at]);

  const head = html`<button class="bar-btn back-to" onClick=${toPlan}><${Icon} name="back" /><span>${exam.name}</span></button>`;
  if (!data) return html`<main class="cards-page view">${head}<div class="running"><span class="spinner" aria-hidden="true"></span></div></main>`;

  const topicTitle = topic ? (data.topics.find((x) => x.id === topic) || {}).title : t("cardsAll");
  const from = data.made ? t("cardsFromBook") : t("cardsFromObjectives");
  if (!data.deck.length) {
    return html`<main class="cards-page view">
      ${head}
      <div class="cards-top"><div><h1>${t("cards")}</h1><p>${t("cardsNone")}</p></div></div>
      ${run ? html`<${RunNote} run=${run} onCancel=${() => api.cancel(exam.id)} />` : html`<div class="row-start"><button class="btn primary" id="writeCards" onClick=${write}>${t("cardsWrite")}</button></div>`}
      ${problem && html`<${Problem} error=${problem} onRetry=${write} toSettings=${toSettings} />`}
    </main>`;
  }

  const known = round ? round.known.length : 0;
  const total = round ? round.ids.length : cards.length;
  const lane =
    mode === "learn"
      ? round && html`<div class="cards-lane"><${Lane} p=${known / Math.max(1, total)} label=${t("cardsKnown", known, total)} /><span>${t("cardsRound", roundNo(round))} · <b>${t("cardsKnown", known, total)}</b></span></div>`
      : mode === "type"
        ? html`<div class="cards-lane"><${Lane} p=${score.done / Math.max(1, cards.length)} label=${t("cardsRight", score.right, score.done)} /><span>${t("modeType")} · <b>${t("cardsRight", score.right, score.done)}</b></span></div>`
        : html`<div class="cards-lane"><${Lane} p=${((at % cards.length) + 1) / cards.length} label=${t("cardsOf", (at % cards.length) + 1, cards.length)} /><span>${t("cardsOf", (at % cards.length) + 1, cards.length)}</span></div>`;

  return html`<main class="cards-page view">
    ${head}
    <div class="cards-top">
      <div>
        <h1>${t("cards")}</h1>
        <p>${topicTitle} · ${t("cardsCount", cards.length, data.deck.length)} · ${from}</p>
      </div>
      ${mode === "learn" && round && round.streak >= 3 && html`<span class="streak">${t("cardsStreak", round.streak)}</span>`}
    </div>
    <div class="cards-tools">
      <div class="seg" role="radiogroup" aria-label=${t("cardsMode")}>
        ${["flip", "learn", "type"].map(
          (m) =>
            html`<button role="radio" aria-checked=${String(mode === m)} data-mode=${m} onClick=${() => {
              setMode(m);
              setFlipped(false);
              setTyped("");
              setChecked(null);
            }}>${t("mode" + m[0].toUpperCase() + m.slice(1))}</button>`,
        )}
      </div>
      ${data.topics.length > 0 &&
      html`<select class="field topic-pick" aria-label=${t("cardsTopic")} value=${topic || ""} onChange=${(e) => {
        setTopic(e.target.value || null);
        setAt(0);
        setScore({ right: 0, done: 0 });
      }}>
        <option value="">${t("cardsAll")}</option>
        ${data.topics.filter((x) => data.deck.some((c) => c.topicId === x.id)).map((x) => html`<option value=${x.id}>${x.title}</option>`)}
      </select>`}
    </div>
    ${plain &&
    html`<div class="plan-note cards-note" role="note">
      ${run ? html`<${RunNote} run=${run} onCancel=${() => api.cancel(exam.id)} />` : html`<p>${t("cardsPlain")}</p><button class="btn second" id="writeCards" onClick=${write}>${t("cardsWrite")}</button>`}
    </div>`}
    ${problem && html`<${Problem} error=${problem} onRetry=${write} toSettings=${toSettings} />`}
    ${lane}
    ${mode === "learn" && round && !round.queue.length
      ? html`<section class="card done-card">
          <p class="front-term">${t("cardsAllSit")}</p>
          <p class="front-hint">${t("cardsAllSitText", total, Object.keys(round.missed).length)}</p>
          <button class="btn primary" id="newRound" onClick=${() => learn({ start: topic })}>${t("cardsNewRound")}</button>
        </section>`
      : card && (mode === "type" ? html`<${TypeCard} card=${card} typed=${typed} setTyped=${setTyped} checked=${checked} check=${check} input=${input} />` : html`<${Card} card=${card} flipped=${flipped} flip=${() => setFlipped(!flipped)} />`)}
    ${mode === "learn" && card && flipped && html`<div class="card-actions"><button class="btn second" id="again" onClick=${() => learn({ knew: false })}>${t("cardsAgain")}</button><button class="btn primary" id="knowIt" onClick=${() => learn({ knew: true })}>${t("cardsKnowIt")}</button></div>`}
    ${mode === "learn" && card && !flipped && html`<div class="card-actions one"><button class="btn primary" id="flip" onClick=${() => setFlipped(true)}>${t("cardsShow")}</button></div>`}
    ${mode === "flip" && html`<div class="card-actions"><button class="btn second" onClick=${() => next(-1)}>${t("back")}</button><button class="btn primary" id="nextCard" onClick=${() => next(1)}>${t("next")}</button></div>`}
    <p class="keys">${t(mode === "learn" ? (flipped ? "cardsKeysLearn" : "cardsKeysFlip") : mode === "type" ? "cardsKeysType" : "cardsKeysFlip")}</p>
    ${mode === "learn" &&
    round &&
    html`<div class="round">
      <div class="round-head"><span>${t("cardsThisRound")}</span><span>${t("cardsLeft", new Set(round.queue.map((x) => x.id)).size)}</span></div>
      <div class="deck">
        ${round.ids.map((cid) => {
          const c = byId.get(cid);
          const state = round.queue.length && round.queue[0].id === cid ? "now" : round.known.includes(cid) ? "known" : round.missed[cid] ? "again" : "";
          return c && html`<span class=${"chip " + state}>${c.term}</span>`;
        })}
      </div>
    </div>`}
  </main>`;
}

const roundNo = (round) => (round.queue.length ? round.queue[0].pass : 1 + Math.max(0, ...Object.values(round.missed)));

function Card({ card, flipped, flip }) {
  const page = card.page ? html`<span class="src">${t("cardsPage", card.page)}</span>` : null;
  // 0.7 fix: without a meaning yet, the front shows one language and the back the other.
  const bare = !card.def && !card.def2;
  if (!flipped)
    return html`<section class="card" data-side="front" onClick=${flip}>
      <span class="side-label">${t("cardsTerm")}</span>${page}
      <p class="front-term">${card.term}</p>
      ${card.term2 && !bare && html`<p class="front-term2">${card.term2}</p>`}
      <p class="front-hint">${t("cardsHint")}</p>
    </section>`;
  const plain = !card.def && !card.def2;
  return html`<section class="card" data-side="back" onClick=${flip}>
    <span class="side-label">${t("cardsMeaning")}</span>${page}
    <p class="back-term">${card.term}${card.term2 ? ` · ${card.term2}` : ""}</p>
    ${plain ? html`<p class="back-def">${card.term2 || card.term}</p>` : html`<p class="back-def">${card.def || card.def2}</p>`}
    ${card.def && card.def2 && html`<p class="back-def2">${card.def2}</p>`}
    ${(card.ex || card.ex2) && html`<p class="back-ex">${card.ex || card.ex2}${card.ex && card.ex2 ? html`<span class="ex2">${card.ex2}</span>` : ""}</p>`}
  </section>`;
}

function TypeCard({ card, typed, setTyped, checked, check, input }) {
  const plain = !card.def && !card.def2;
  return html`<section class="card" data-side="type">
    <span class="side-label">${t("cardsWhich")}</span>${card.page ? html`<span class="src">${t("cardsPage", card.page)}</span>` : null}
    <p class="back-def">${plain ? card.term2 || "" : card.def || card.def2}</p>
    ${!plain && card.def && card.def2 && html`<p class="back-def2">${card.def2}</p>`}
    <div class="typein">
      <input
        ref=${input}
        class=${"field" + (checked ? (checked.right ? " right" : " wrong") : "")}
        id="typeTerm"
        value=${typed}
        spellcheck=${false}
        autocomplete="off"
        maxlength="200"
        aria-label=${t("cardsWhich")}
        onInput=${(e) => setTyped(e.target.value)}
        onKeyDown=${(e) => e.key === "Enter" && (e.preventDefault(), check())}
      />
      ${checked &&
      html`<p class=${"verdict " + (checked.right ? "right" : "wrong")} role="status">
        <${Icon} name=${checked.right ? "check" : "x"} size=${14} />
        ${checked.right ? t(checked.exact ? "cardsRightIs" : "cardsTypo", checked.term) : t("cardsWrongIs", card.term + (card.term2 && !plain ? ` · ${card.term2}` : ""))}
      </p>`}
      <button class="btn primary" id="checkTerm" onClick=${check}>${t(checked ? "next" : "cardsCheck")}</button>
    </div>
  </section>`;
}
