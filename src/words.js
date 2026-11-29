// Answers in words, compared on this Mac without an AI: the same words after folding case,
// umlauts and punctuation, in German or English. Only a sure match says "right"; anything else
// is "unsure" (the solution is shown and the person, or their AI, judges). Never "wrong".

/** A text folded for comparing: lower case, ä -> ae, ß -> ss, accents and punctuation gone. */
function fold(text) {
  return String(text || "")
    .toLowerCase()
    .replace(/ä/g, "ae")
    .replace(/ö/g, "oe")
    .replace(/ü/g, "ue")
    .replace(/ß/g, "ss")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

// Little words that carry no meaning of their own, in German and English.
const FILLER = new Set(
  "der die das den dem des ein eine einen einem einer eines und oder von vom zu zum zur im in am an auf mit fuer bei ist sind wird werden es sie er the a an and or of to in on at for with by is are be it its this that".split(" "),
);

/** The meaningful words of a text, folded. */
const tokens = (text) => fold(text).split(" ").filter((w) => w && !FILLER.has(w));

/** Edit distance of two short words, capped: small typos count as the same word. */
function near(a, b) {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 2 || Math.min(a.length, b.length) < 5) return false;
  const max = a.length >= 9 ? 2 : 1;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length] <= max;
}

/** Does a key ("Regress", or alternatives "Prämie|premium") appear in the typed words? */
function hasKey(typed, key) {
  return String(key)
    .split("|")
    .map((alt) => tokens(alt))
    .filter((alt) => alt.length)
    // A key inside a longer word counts once (a compound like «Privathaftpflicht»), not a word
    // that holds it twice or is glued to another copy of the answer.
    .some((alt) => alt.every((k) => typed.some((w) => near(w, k) || (k.length >= 6 && w.includes(k) && w.indexOf(k) === w.lastIndexOf(k)))));
}

/**
 * Is `typed` the same as one of the accepted answers (`accept`: German, English, other wordings),
 * or does it hold every key term (`keys`)? "right" or "unsure", never "wrong".
 */
function match(typed, { accept = [], keys = [] } = {}) {
  const words = tokens(typed);
  if (!words.length) return "unsure";
  for (const a of accept) {
    const want = tokens(a);
    if (want.length && want.length === words.length && want.every((w, i) => near(w, words[i]))) return "right";
  }
  const usable = keys.filter((k) => tokens(k).length);
  // An answer that says «no» / «kein» next to the key terms, or with words glued to another copy
  // of themselves («insurancecomprehensive»), is not taken as right on this Mac.
  const negated = /(^|[^a-zäöü])(kein\w*|nicht|ohne|no|not|without|never|nie)(?![a-zäöü])/i.test(String(typed));
  const glued = words.some((w) => words.some((v) => v !== w && v.length >= 6 && w.length >= v.length + 5 && w.includes(v)));
  if (glued) return "unsure";
  if (usable.length && !negated && usable.every((k) => hasKey(words, k))) return "right";
  return "unsure";
}

/** Which language a text is mostly in: "de", "en" or "" when it cannot tell. */
const DE = new Set("der die das und ist nicht mit eine einer wird werden auch sich fuer bei oder sind dass wenn kann zum zur durch".split(" "));
const EN = new Set("the and is not with which will also for or are that when can to of by from this".split(" "));
function language(text) {
  let de = 0;
  let en = 0;
  for (const w of fold(text).split(" ")) {
    if (DE.has(w)) de++;
    if (EN.has(w)) en++;
  }
  if (de + en < 5) return "";
  if (de > en * 1.5) return "de";
  if (en > de * 1.5) return "en";
  return "";
}

module.exports = { fold, tokens, near, match, language };
