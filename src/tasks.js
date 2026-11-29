// The book's exercises as tasks in the app: is a typed result right, and what follows from it.
// Only the final result is typed (a number, several numbers, a choice or an expression): the
// working is done on paper.
const answers = require("./answers");
const expr = require("./expr");
const planner = require("./planner");

/** Every task of an exam's plan, with its topic. */
const allTasks = (exam) => (exam.strategy ? exam.strategy.topics.flatMap((t) => (t.tasks || []).map((task) => ({ task, topic: t }))) : []);

// Two answers where one is asked for: "4 oder 5", "3 bis 5", "1, 2, 3", "±4".
const HEDGED = /±|\+\/-|\+-|\d\s*(?:;|\||\boder\b|\bor\b|\bund\b|\band\b|\bbis\b|\bto\b|,\s)\s*[-−+]?\d/i;

/**
 * What a typed result is, for `task`: { verdict } with "right", "wrong" (only when the app is
 * sure), "ask" (the writing allows another reading that would be right, or it names two results
 * where one is asked for: `suggest` holds the reading with brackets, or `one` is true) or
 * "unsure" (the app cannot tell: the solution is shown and the person judges).
 */
function check(task, typed) {
  if (task.type === "choice") return { verdict: Number.isInteger(typed) && typed === task.correct ? "right" : "wrong" };
  const text = typeof typed === "string" ? typed.trim().slice(0, 400) : "";
  if (!text) return { verdict: "wrong" };
  const tolerance = task.tolerance || 0;
  const near = (v) => Number.isFinite(v) && Math.abs(v - task.value) <= Math.max(tolerance, Math.abs(task.value) * 1e-6, 1e-12);
  if (task.type === "number") {
    if (HEDGED.test(text)) return { verdict: "ask", one: true };
    if (answers.numberRight(text, task.value, tolerance)) return { verdict: "right" };
    // "3/4", "sqrt(2)/2": worked out here, never run as code.
    if (near(expr.value(text.split("=").pop()))) return { verdict: "right" };
    const other = expr.alternatives(text).find((alt) => near(expr.value(alt)));
    return other ? { verdict: "ask", suggest: other } : { verdict: "wrong" };
  }
  if (task.type === "numbers") {
    const right = task.ordered ? answers.numbersInOrder(text, task.values, tolerance) : answers.numbersRight(text, task.values, tolerance);
    return { verdict: right ? "right" : "wrong" };
  }
  if (task.type === "expression") {
    const same = expr.compare(text, task.expression);
    if (same === true) return { verdict: "right" };
    const other = expr.alternatives(text).find((alt) => expr.compare(alt, task.expression) === true);
    if (other) return { verdict: "ask", suggest: other };
    return { verdict: same === null ? "unsure" : "wrong" };
  }
  return { verdict: "unsure" };
}

/** true (right), false (wrong) or null (a question back, or the app cannot tell). */
function isRight(task, typed) {
  const { verdict } = check(task, typed);
  return verdict === "right" ? true : verdict === "wrong" ? false : null;
}

/**
 * Takes a typed result into the exam (`e`, changed in place): the task's tries, whether it is
 * right, the step ticked off when all its tasks are right, and a task that was wrong comes back
 * once more at the end of the plan. Returns whether it was right.
 */
function answer(e, taskId, typed, today) {
  const found = allTasks(e).find((x) => x.task.id === taskId);
  if (!found) return null;
  const { task, topic } = found;
  const judged = check(task, typed);
  // A question back ("did you mean 1/(2x)?") counts for nothing yet.
  if (judged.verdict === "ask") return { right: false, sure: false, verdict: "ask", suggest: judged.suggest || null, one: Boolean(judged.one) };
  const right = judged.verdict === "right";
  // A task whose solution could not be confirmed, or a result the app cannot judge, never counts
  // as wrong: the solution is shown, and the person judges.
  const sure = task.checked !== "none" && judged.verdict !== "unsure";
  e.taskResults = e.taskResults || {};
  const before = planner.tickOf(e.taskResults, taskId) || { tries: 0, wrong: 0 };
  const now = { ...before, tries: before.tries + 1, right, date: today, at: Date.now() };
  if (!right && sure) now.wrong = (before.wrong || 0) + 1;
  if (!sure) now.seen = true;
  e.taskResults[taskId] = now;
  const step = topic.steps.find((st) => st.id === task.step);
  const ofStep = (topic.tasks || []).filter((x) => x.step === task.step && x.type !== "paper");
  const settled = (x) => {
    const r = planner.tickOf(e.taskResults, x.id) || {};
    if (x.type === "parts") return partsSettled(x, r);
    return r.right || (x.checked === "none" && r.seen);
  };
  if (step && (right || !sure) && ofStep.every(settled) && !planner.tickOf(e.done, step.id)) {
    e.done[step.id] = { date: today, minutes: step.minutes, at: Date.now() };
    delete e.floor;
  }
  // Wrong once: it comes back later, after the rest of the plan.
  const againId = `again:${taskId}`;
  e.again = e.again || [];
  if (!right && sure && !e.again.some((a) => a.id === againId)) {
    e.again.push({ id: againId, topicId: topic.id, from: "task", score: null, steps: [{ id: `${taskId}/again`, kind: "solve", material: task.material, page: task.page, labels: [task.label], minutes: task.minutes || 5, repeat: true, tasks: [taskId] }] });
  }
  // Right on a later try (another day): its repetition is done.
  const back = e.again.find((a) => a.id === againId);
  if (right && back && before.wrong && before.date !== today) e.done[`${taskId}/again`] = { date: today, minutes: task.minutes || 5, at: Date.now() };
  return { right, sure, verdict: right ? "right" : sure ? "wrong" : "unsure" };
}

/** "My result was right": the person's own judgement counts, as in the final exam. */
function overrule(e, taskId, today) {
  const found = allTasks(e).find((x) => x.task.id === taskId);
  if (!found) return false;
  const { task, topic } = found;
  e.taskResults = e.taskResults || {};
  const before = planner.tickOf(e.taskResults, taskId) || { tries: 0, wrong: 0 };
  e.taskResults[taskId] = { ...before, tries: Math.max(1, before.tries), wrong: 0, right: true, own: true, date: today, at: Date.now() };
  e.again = (e.again || []).filter((a) => a.id !== `again:${taskId}`);
  const step = topic.steps.find((st) => st.id === task.step);
  const ofStep = (topic.tasks || []).filter((x) => x.step === task.step && x.type !== "paper");
  const settled = (x) => {
    const r = planner.tickOf(e.taskResults, x.id) || {};
    if (x.type === "parts") return partsSettled(x, r);
    return r.right || (x.checked === "none" && r.seen);
  };
  if (step && ofStep.every(settled) && !planner.tickOf(e.done, step.id)) e.done[step.id] = { date: today, minutes: step.minutes, at: Date.now() };
  return true;
}

// ------------------------------------------------------------ 0.7: exercises with sub-parts
// A book exercise with sub-questions (a, b, c and nested 1), 2), 3)) is one task of type
// "parts": one answer per part, each checked on its own. A part is "right" only when the app is
// sure; a part it cannot judge is "unsure" (its solution is shown and the person says «stimmt»
// or «stimmt nicht»). Only a sure miss or the person's own «stimmt nicht» counts as wrong, and a
// wrong part comes back the next day. Results live in taskResults[id].parts[key].
const words = require("./words");

/** The key of a part: its group and label, "a1" for a) 1). */
const partKey = (p) => p.key || require("./parts").keyOf(p.group, p.label);

/** The day after a YYYY-MM-DD date. */
function nextDay(iso) {
  const d = new Date(iso + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

/** What one typed part is: { verdict: "right" | "wrong" | "unsure" | "ask" }. */
function checkPart(part, typed) {
  const sure = part.checked && part.checked !== "none";
  if (part.kind === "choice") {
    if (!Number.isInteger(typed)) return { verdict: "unsure" };
    if (typed === part.correct) return { verdict: sure ? "right" : "unsure" };
    return { verdict: sure ? "wrong" : "unsure" };
  }
  const text = typeof typed === "string" ? typed.trim().slice(0, 2000) : "";
  if (!text) return { verdict: "unsure", empty: true };
  if (part.kind === "number") {
    if (HEDGED.test(text)) return { verdict: "ask", one: true };
    const tolerance = part.tolerance || 0;
    const ok = answers.numberRight(text, part.value, tolerance) || (Number.isFinite(expr.value(text.split("=").pop())) && Math.abs(expr.value(text.split("=").pop()) - part.value) <= Math.max(tolerance, Math.abs(part.value) * 1e-6, 1e-12));
    if (ok) return { verdict: sure ? "right" : "unsure", match: true };
    return { verdict: sure ? "wrong" : "unsure" };
  }
  // Words: right only on a sure match with the solution in either language, else the person judges.
  return { verdict: words.match(text, { accept: part.accept || [], keys: part.keys || [] }) === "right" ? "right" : "unsure" };
}

/** Is a parts task settled for its step: every part answered right, or judged by the person? */
function partsSettled(task, result) {
  const got = (result && result.parts) || {};
  return task.parts.every((p) => {
    const r = got[partKey(p)];
    // Settled: right, judged (by the person or the AI), or checked wrong on this Mac. A part
    // still «to judge» (unsure, or solved on paper and not compared yet) keeps the step open.
    return r && (r.right || r.own !== undefined || r.ai !== undefined || (r.tries > 0 && !r.seen));
  });
}

/** Ticks the step off when every task of it is settled (shared by typed and parts tasks). */
function tickStep(e, topic, task, today) {
  const step = topic.steps.find((st) => st.id === task.step);
  if (!step || planner.tickOf(e.done, step.id)) return;
  const ofStep = (topic.tasks || []).filter((x) => x.step === task.step && x.type !== "paper");
  const settled = (x) => {
    const r = planner.tickOf(e.taskResults, x.id) || {};
    if (x.type === "parts") return partsSettled(x, r);
    return r.right || (x.checked === "none" && r.seen);
  };
  if (ofStep.every(settled)) {
    e.done[step.id] = { date: today, minutes: step.minutes, at: Date.now() };
    delete e.floor;
  }
}

/** The wrong parts of a task come back the next day, as one repetition step with only those parts. */
function bringBack(e, topic, task, wrongKeys, today) {
  const againId = `again:${task.id}`;
  e.again = e.again || [];
  const old = e.again.find((a) => a.id === againId);
  if (old) {
    const st = old.steps[0];
    if (st && !planner.tickOf(e.done, st.id)) st.parts = [...new Set([...(st.parts || []), ...wrongKeys])];
    return;
  }
  e.again.push({
    id: againId,
    topicId: topic.id,
    from: "task",
    score: null,
    steps: [{ id: `${task.id}/again`, kind: "solve", material: task.material, page: task.page, labels: [task.label], minutes: Math.max(2, Math.round(((task.minutes || 5) * wrongKeys.length) / task.parts.length)), repeat: true, tasks: [task.id], parts: wrongKeys, notBefore: nextDay(today) }],
  });
}

/**
 * Takes the typed parts of a "parts" task into the exam (`e`, changed in place). `typed` maps a
 * part's key to its text (or a choice's position); parts not in it stay as they were. `paper`:
 * the person solved on paper and only compares (nothing typed is checked). Returns
 * { parts: { key: { verdict } }, right, wrong, unsure }.
 */
function answerParts(e, taskId, typed, today, { paper = false } = {}) {
  const found = allTasks(e).find((x) => x.task.id === taskId);
  if (!found || found.task.type !== "parts" || !typed || typeof typed !== "object") return null;
  const { task, topic } = found;
  e.taskResults = e.taskResults || {};
  const before = planner.tickOf(e.taskResults, taskId) || { tries: 0, wrong: 0 };
  const parts = { ...(before.parts || {}) };
  const out = {};
  const wrong = [];
  for (const p of task.parts) {
    const key = partKey(p);
    if (!Object.prototype.hasOwnProperty.call(typed, key)) continue;
    const old = parts[key] || { tries: 0 };
    if (paper) {
      out[key] = { verdict: "unsure", solution: true };
      parts[key] = { ...old, seen: true, date: today };
      continue;
    }
    const judged = checkPart(p, typed[key]);
    if (judged.empty) continue;
    out[key] = { verdict: judged.verdict, one: Boolean(judged.one) };
    if (judged.verdict === "ask") continue;
    // What was typed stays on this Mac (it is never part of a shared file), to show it again.
    const now = { tries: old.tries + 1, right: judged.verdict === "right", date: today, at: Date.now(), wrongs: old.wrongs || 0, typed: Number.isInteger(typed[key]) ? typed[key] : String(typed[key]).slice(0, 2000) };
    if (judged.verdict === "unsure") now.seen = true;
    if (judged.verdict === "wrong") {
      now.wrongs += 1;
      wrong.push(key);
    }
    parts[key] = now;
  }
  finishParts(e, topic, task, before, parts, wrong, today);
  return summarise(task, parts, out);
}

/**
 * The person's own judgement of a part («stimmt» / «stimmt nicht»), after comparing with the
 * solution: it counts, and «stimmt nicht» brings the part back the next day.
 */
function judgePart(e, taskId, key, right, today, by = "own") {
  const found = allTasks(e).find((x) => x.task.id === taskId);
  if (!found || found.task.type !== "parts" || typeof right !== "boolean") return null;
  const { task, topic } = found;
  if (!task.parts.some((p) => partKey(p) === key)) return null;
  e.taskResults = e.taskResults || {};
  const before = planner.tickOf(e.taskResults, taskId) || { tries: 0, wrong: 0 };
  const parts = { ...(before.parts || {}) };
  const old = parts[key] || { tries: 0 };
  parts[key] = { ...old, tries: Math.max(1, old.tries), right, ...(by === "ai" ? { ai: right } : { own: right }), seen: true, date: today, at: Date.now(), wrongs: (old.wrongs || 0) + (right ? 0 : 1) };
  finishParts(e, topic, task, before, parts, right ? [] : [key], today);
  return summarise(task, parts, { [key]: { verdict: right ? "right" : "wrong" } });
}

function finishParts(e, topic, task, before, parts, wrong, today) {
  const all = task.parts.every((p) => (parts[partKey(p)] || {}).right);
  const wrongs = Object.values(parts).reduce((n, r) => n + (r.wrongs || 0), 0);
  e.taskResults[task.id] = { ...before, tries: before.tries + 1, right: all, wrong: wrongs, date: today, at: Date.now(), parts, ...(task.parts.every((p) => parts[partKey(p)]) ? { seen: true } : {}) };
  tickStep(e, topic, task, today);
  if (wrong.length) bringBack(e, topic, task, wrong, today);
  // The repetition is done when its parts are right on a later day.
  const back = (e.again || []).find((a) => a.id === `again:${task.id}`);
  const st = back && back.steps[0];
  if (st && !planner.tickOf(e.done, st.id) && (st.parts || []).every((k) => (parts[k] || {}).right && parts[k].date !== undefined && (!st.notBefore || today >= st.notBefore))) {
    e.done[st.id] = { date: today, minutes: st.minutes, at: Date.now() };
  }
}

function summarise(task, parts, out) {
  const n = { right: 0, wrong: 0, unsure: 0, open: 0 };
  for (const p of task.parts) {
    const r = parts[partKey(p)];
    if (!r) n.open++;
    else if (r.right) n.right++;
    else if (r.own === false || r.ai === false || (r.wrongs && !r.seen)) n.wrong++;
    else n.unsure++;
  }
  return { parts: out, ...n };
}

module.exports = { check, isRight, answer, overrule, allTasks, partKey, checkPart, answerParts, judgePart, partsSettled, nextDay };
