// How the coach reads a play call: the call is split into words and matched,
// longest phrase first, against the recorded vocabulary (clip ids "c.<slug>").
// The vocabulary covers every playbook's terms, so any call built from them
// can be read, whichever generator produced it. The build script
// (scripts/qb-audio/phrases.mjs) uses the same normalization.

export const MAX_PHRASE_WORDS = 4;

const WORD_FIXES = { rt: "right", lt: "left", "i-right": "i", "→": "" };

// "Gun Trips Rt" -> ["gun", "trips", "right"]; "2-Jet" -> ["2", "jet"];
// a Coryell route number "896" -> ["8", "96"] (read "eight ninety-six").
export function callWords(text) {
  const out = [];
  for (let raw of String(text).replace(/→/g, " ").replace(/&/g, " and ").split(/[\s,/]+/)) {
    raw = raw.toLowerCase().replace(/[^a-z0-9'-]/g, "").replace(/'s$/, "");
    if (!raw) continue;
    if (WORD_FIXES[raw] !== undefined) {
      if (WORD_FIXES[raw]) out.push(WORD_FIXES[raw]);
      continue;
    }
    for (const part of raw.split("-")) {
      if (!part) continue;
      if (/^\d{3}$/.test(part)) {
        out.push(part[0]);
        if (part[1] === "0") out.push("oh", part[2]);
        else out.push(String(+part.slice(1)));
      } else if (/^\d+$/.test(part)) out.push(String(+part));
      else out.push(part);
    }
  }
  return out;
}

export const phraseId = (words) => `c.${words.join("-")}`;

// Greedy longest match. Returns { ids, missing }.
export function matchWords(words, has) {
  const ids = [];
  const missing = [];
  for (let i = 0; i < words.length; ) {
    let n = Math.min(MAX_PHRASE_WORDS, words.length - i);
    for (; n > 0; n--) if (has(phraseId(words.slice(i, i + n)))) break;
    if (n === 0) {
      missing.push(words[i]);
      i++;
      continue;
    }
    ids.push(phraseId(words.slice(i, i + n)));
    i += n;
  }
  return { ids, missing };
}

// The parts of a call, in reading order. Accepts the game's call tokens
// ({ kind, text }) or a plain string with the parts separated by commas
// ("21 Personnel, Brown Right Zip, F Jet, 18 Wanda Keeper X Cross").
export function callParts(call) {
  if (typeof call === "string") return call.split(/[,.;]+/).map((s) => s.trim()).filter(Boolean);
  const parts = [];
  for (let i = 0; i < call.length; i++) {
    const t = call[i];
    let text = String(t.text).replace(/^Kill → /, "");
    if (t.kind === "personnel" && /^\d+$/.test(text)) text += " personnel";
    if (t.kind === "formation" && call[i + 1] && call[i + 1].kind === "strength") {
      text += ` ${call[++i].text}`;
    }
    parts.push(text);
  }
  return parts;
}

// Clip ids for the whole call, grouped by part (a short pause between parts).
export function callClipGroups(call, has, { down, togo, goal } = {}) {
  const groups = [];
  const missing = [];
  if (down >= 1 && down <= 4) {
    groups.push([`c.down.${down}`, goal ? "c.togo.goal" : `c.togo.${togo > 20 ? "long" : Math.max(1, Math.round(togo || 10))}`]);
  }
  for (const part of callParts(call)) {
    const m = matchWords(callWords(part), has);
    if (m.ids.length) groups.push(m.ids);
    missing.push(...m.missing);
  }
  return { groups, missing };
}

// QB lines at the line of scrimmage.
const slug = (s) =>
  String(s)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

export const qbIds = {
  mike: (num) => `q.mike.${num}`,
  slide: (dir) => `q.slide.${dir < 0 ? "lion" : "ram"}`,
  kill: (conceptName) => ["q.kill", `q.concept.${slug(conceptName)}`],
  check: (conceptName) => ["q.check", `q.concept.${slug(conceptName)}`],
  maxProtect: (on) => (on ? "q.max" : "q.base"),
  // Audibles in the playbook's code (qb/js/sim/audible-codes.js).
  killWord: (word) => `q.killword.${slug(word)}`,
  code: (word) => `q.code.${slug(word)}`,
  breakHuddle: (count) => `q.break.${count === "silent" ? "silent" : count === 2 ? "two" : count === 3 ? "three" : "one"}`,
};

// The engine's bark strings, mapped to what the QB actually yells. Barks not
// listed here are on-screen notes, not words he says.
export const BARK_CLIPS = {
  "Omaha! Omaha!": "q.dummy.omaha",
  "Alert, alert! Black 80!": "q.dummy.alert",
  "Kill, kill... dummy!": "q.dummy.kill",
  "Easy, easy! Blue 42!": "q.dummy.easy",
  "Blue 80! Blue 80! HUT!": "q.hard.blue80",
  "Green 19! Green 19... HUT-HUT!": "q.hard.green19",
  "Black 42... SET-HUT!": "q.hard.black42",
  "Hut!": "q.hut",
  "Set, hut!": "q.sethut",
  "Green nineteen, set hut!": "q.cadence.green19",
  "Blue eighty, hut!": "q.cadence.blue80",
  "Clock it! Spike.": "q.spike",
  "Kill! Kill!": "q.kill",
};

export const DUMMY_IDS = ["q.dummy.omaha", "q.dummy.alert", "q.dummy.kill", "q.dummy.easy"];
export const HARD_COUNT_IDS = ["q.hard.blue80", "q.hard.green19", "q.hard.black42"];
export const FIRST_HUT_IDS = ["q.sethut", "q.cadence.green19", "q.cadence.blue80"];

export { slug };
