// Lists every clip the coach and the QB can say, with the words the TTS reads.
//
// The coach's vocabulary covers the terms of all five coach playbooks
// (Shanahan, McVay, McCarthy, Reid, Ben Johnson; see docs/coach-playbooks.md
// in the Project store): personnel, formations, motions and shifts,
// protections, run and play-action actions, concepts and play names, route
// tags, kill words and snap counts. Calls are read by longest-phrase match
// (qb/js/audio/lexicon.js), so a call built from these terms can be read
// whichever generator built it.
//
// Fails if any call buildCall can make today, or any example call or play
// name from the playbooks, has a word with no clip.
//
//   node scripts/qb-audio/phrases.mjs > WORK/phrases.json
import { FORMATIONS, CONCEPTS, buildCall } from "../../qb/js/sim/offense.js";
import { callParts, callWords, matchWords, phraseId, qbIds, BARK_CLIPS, slug } from "../../qb/js/audio/lexicon.js";
import { PLAYBOOKS } from "../../qb/js/sim/playbooks.js";
import { CODE_BOOKS } from "../../qb/js/sim/audible-codes.js";
import { PLAYBOOK_CALLS, PLAYBOOK_PLAYS } from "./playbooks.mjs";

const ONES = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
const num = (n) => (n < 20 ? ONES[n] : TENS[Math.floor(n / 10)] + (n % 10 ? `-${ONES[n % 10]}` : ""));
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

// How single words are read when the spelling would mislead the TTS.
const SAY = {
  a: "A", b: "B", f: "F", h: "H", r: "R", t: "T", u: "U", w: "W", x: "X", y: "Y", z: "Z",
  rb: "R B", te: "T E", wr: "W R", fb: "F B", hb: "H B", qb: "Q B",
  rpo: "R P O", oz: "O Z", iz: "I Z", pa: "play action", i: "I",
};

// Vocabulary, as written in calls. Multi-word entries are read as one phrase
// (better prosody); every single word is also recorded on its own.
const PERSONNEL = ["10", "11", "12", "13", "20", "21", "22", "23"].map((p) => `${p} personnel`);
const FORMATIONS_V = [
  "gun", "shotgun", "pistol", "under center", "ace", "i", "pro", "twins", "trips", "trey", "bunch", "doubles", "empty", "quads", "deuce",
  "stack", "slot", "wing", "tight", "nasty", "flex", "wide", "open", "close", "closed", "heavy", "jumbo", "spread", "split", "strong", "weak",
  "brown", "blue", "red", "green", "gold", "black", "white", "orange", "purple", "east", "west", "king", "queen", "jack",
  "right", "left", "rip", "liz", "rex", "lex", "bone", "unbalanced", "offset", "near", "far", "nub", "solo", "dice", "tackle over",
  "gun trips", "gun trey", "gun doubles", "gun bunch", "gun empty", "gun twins", "gun right slot", "gun left slot",
  "gun trips right", "gun trips left", "gun trey right", "gun trey left", "gun doubles right", "gun doubles left",
  "gun bunch right", "gun bunch left", "gun empty right", "gun empty left", "ace right", "ace left",
  "tight right", "tight left", "brown right", "brown left", "i right", "i left", "trips right", "trips left",
  "bunch right", "bunch left", "trey right", "trey left", "empty right", "empty left", "doubles right", "doubles left",
];
const MOTIONS_V = [
  "jet", "zip", "zoom", "fly", "orbit", "rocket", "return", "yo-yo", "shift", "shift to", "trade", "glide", "peel", "across", "motion",
  "snap motion", "short", "long", "fake", "slice", "flash", "rattle", "fast", "late", "to", "over", "back", "tailback", "halfback",
  "fullback", "number", "x", "y", "z", "h", "f", "u", "t", "a", "r", "b", "w", "rb", "te", "wr", "fb", "hb", "qb",
];
const PROTECTIONS_V = [
  "ram", "lion", "max", "max protect", "scat", "slide", "full slide", "half slide", "big on big", "base", "gap", "man", "zone", "hot",
  "sight", "keep", "chip", "turn", "solid", "protection", "jet protection",
];
const RUNS_V = [
  "wide zone", "outside zone", "inside zone", "oz", "iz", "duo", "power", "counter", "trap", "toss", "sweep", "stretch", "split zone",
  "wham", "dart", "pin pull", "wanda", "keeper", "boot", "naked", "waggle", "play action", "pa", "fake", "long fake", "flea flicker",
  "reverse", "end around", "zone read", "read", "run", "pass", "draw", "qb draw", "sneak",
];
const CONCEPTS_V = [
  "stick", "slant flat", "smash", "mesh", "drive", "shallow", "four verts", "verts", "all go", "all go special", "special", "dagger",
  "dagger stick", "yankee", "burner post", "burner", "drift", "leak", "leak shot", "shot", "over wheel", "texas", "spacing", "dragon",
  "flood", "y cross", "x cross", "curl flat", "snag", "spot", "levels", "mills", "z in", "screen", "jet sweep", "bubble", "shovel",
  "shovel option", "option", "crossers", "play action crossers", "long dig", "long fake dig", "glance", "zone glance", "zone glance rpo",
  "rpo", "double slant", "double slants", "boot flood", "boot keeper", "te screen", "rb screen", "jet sweep rb screen", "f bang",
  "hank", "ohio", "florida", "utah", "dakota", "kansas", "nevada", "oregon", "arizona", "georgia", "tampa",
  "cobra", "viper", "tiger", "eagle", "hawk", "falcon", "mustang", "bronco", "rhino", "bear", "wolf", "shark", "raven", "panther",
  "y banana", "spider", "y sail", "h option", "x dig", "z post", "y fly", "x go", "z go",
];
const ROUTES_V = [
  "slant", "flat", "hitch", "curl", "out", "in", "dig", "post", "corner", "go", "fade", "seam", "wheel", "swing", "angle", "arrow",
  "drag", "cross", "snag", "sit", "choice", "bend", "flare", "release", "burst", "nod", "sluggo", "whip", "stutter", "comeback",
  "sail", "pivot", "stalk", "block", "delay", "banana", "stop", "deep", "quick", "speed out", "out and up", "double move", "bang",
  "corner post", "post corner", "hook", "slant and go", "route", "tag",
];
const CALLS_V = ["kill", "check", "can", "alert", "opposite", "flip", "mirror", "kill it", "on", "hard count", "ready", "break", "and", "with", "off", "first sound"];

// Read with final intonation and the coach's repeat.
const FINALS = {
  "on one": "On one, on one.",
  "on two": "On two, on two.",
  "on three": "On three, on three.",
  "on first sound": "On first sound, first sound.",
  "on sound": "On the sound, on sound.",
  silent: "Silent count, silent.",
  "silent count": "Silent count, silent.",
  freeze: "Freeze, freeze.",
};

function sayWords(words) {
  return words
    .map((w) => (/^\d+$/.test(w) ? num(+w) : SAY[w] ?? w))
    .join(" ")
    .replace(/\byo yo\b/g, "yo-yo")
    .replace(/^(.)/, (c) => c.toUpperCase());
}

const coach = new Map();
const add = (map, id, entry) => {
  const key = JSON.stringify(entry);
  if (map.has(id) && JSON.stringify(map.get(id)) !== key) throw new Error(`clip ${id} has two readings: ${key} / ${JSON.stringify(map.get(id))}`);
  map.set(id, entry);
};
// A line read inside a carrier sentence: the TTS reads pre + say + post and
// tts.py keeps only `say`, so words get mid-sentence prosody.
const midCall = (say) => ({ say, pre: "Okay, ", post: ", go." });

function addPhrase(written) {
  const words = callWords(written);
  if (!words.length) return;
  const key = words.join(" ");
  add(coach, phraseId(words), FINALS[key] ? { text: FINALS[key] } : midCall(sayWords(words)));
  if (words.length > 1) for (const w of words) addPhrase(w);
}

for (const p of [...PERSONNEL, ...FORMATIONS_V, ...MOTIONS_V, ...PROTECTIONS_V, ...RUNS_V, ...CONCEPTS_V, ...ROUTES_V, ...CALLS_V, ...Object.keys(FINALS)]) addPhrase(p);
for (let n = 0; n <= 99; n++) addPhrase(String(n));
addPhrase("oh");
for (const c of Object.values(CONCEPTS)) addPhrase(c.name);
// The game's playbooks: calls carry the book's play name and formation words.
const playName = (name) => name.replace(/[()]/g, "").replace(/\s*\/\s*/g, " ");
for (const book of Object.values(PLAYBOOKS)) {
  for (const p of book.plays) addPhrase(playName(p.name));
  for (const f of Object.values(book.verbiage.formations || {})) addPhrase(f);
}

const DOWNS = ["First and", "Second and", "Third and", "Fourth and"];
DOWNS.forEach((d, i) => add(coach, `c.down.${i + 1}`, { say: d, pre: "", post: " seven, okay." }));
for (let n = 1; n <= 20; n++) add(coach, `c.togo.${n}`, { say: num(n), pre: "Third and ", post: ", okay." });
add(coach, "c.togo.long", { say: "long", pre: "Third and ", post: ", okay." });
add(coach, "c.togo.goal", { say: "goal", pre: "Third and ", post: ", okay." });

// ---- coverage ----
const has = (id) => coach.has(id);
const missing = new Map();
function cover(call, where) {
  for (const part of callParts(call)) {
    for (const w of matchWords(callWords(part), has).missing) missing.set(w, where);
  }
}

const MOTION_TYPES = ["jet", "across", "return", "orbit", "shift"];
for (const fk of Object.keys(FORMATIONS)) {
  const f = FORMATIONS[fk];
  const motions = [null, ...f.skill.flatMap((s) => MOTION_TYPES.map((type) => ({ label: s.label, type })))];
  for (const system of ["westCoast", "coryell", "airRaid"])
    for (const dir of [1, -1])
      for (const concept of Object.keys(CONCEPTS))
        for (const kill of Object.keys(CONCEPTS))
          for (const slide of [1, -1])
            for (const count of [1, 2, "silent"]) {
              cover(buildCall({ formation: fk, dir, concept, kill, slide, count, killed: true, system }), `buildCall ${system}`);
              for (const motion of motions) cover(buildCall({ formation: fk, dir, concept, kill, slide, motion, count, killed: false, system }), `buildCall ${system}`);
            }
}

for (const c of PLAYBOOK_CALLS) cover(c, "playbook example");
for (const [book, plays] of Object.entries(PLAYBOOK_PLAYS)) for (const p of plays) cover(p.replace(/[()]/g, ""), `${book} play`);
for (const book of Object.values(PLAYBOOKS)) for (const p of book.plays) cover(playName(p.name), `${book.id} play`);
if (missing.size) {
  throw new Error(`no clip for: ${[...missing].map(([w, where]) => `${w} (${where})`).join(", ")}`);
}

// ---- QB ----
const qb = new Map();
const DEF_NUMS = [91, 97, 93, 99, 24, 21, 32, 43, 54, 50, 56, 26, 38];
for (const n of DEF_NUMS) add(qb, qbIds.mike(n), { text: `${cap(num(n))}'s the Mike! ${cap(num(n))}!` });
add(qb, qbIds.slide(-1), { text: "Lion! Lion!" });
add(qb, qbIds.slide(1), { text: "Ram! Ram!" });
add(qb, "q.kill", { text: "Kill! Kill!" });
add(qb, "q.check", { text: "Check! Check!" });
const qbConcepts = new Set([...Object.values(CONCEPTS).map((c) => c.name), ...Object.values(PLAYBOOK_PLAYS).flat()]);
for (const name of qbConcepts) {
  const clean = name.replace(/[()]/g, "").replace(/\s*\/\s*/g, " ");
  const said = name === "Screen (RB)" ? "R B screen" : sayWords(callWords(clean.replace(/^\d+\s+/, "")));
  add(qb, `q.concept.${slug(clean)}`, { text: `${said}! ${said}!` });
}
add(qb, qbIds.maxProtect(true), { text: "Max! Max! Everybody stay in!" });
add(qb, qbIds.maxProtect(false), { text: "Base! Base!" });
add(qb, qbIds.breakHuddle(1), { text: "On one, on one. Ready... break!" });
add(qb, qbIds.breakHuddle(2), { text: "On two, on two. Ready... break!" });
add(qb, qbIds.breakHuddle(3), { text: "On three, on three. Ready... break!" });
add(qb, qbIds.breakHuddle("silent"), { text: "Silent count, silent. Ready... break!" });
const BARK_SAY = {
  "q.dummy.kill": "Kill, kill! Alamo! Alamo!",
  "q.dummy.alert": "Alert, alert! Black eighty!",
  "q.dummy.easy": "Easy, easy! Blue forty-two!",
  "q.hard.blue80": "Blue eighty! Blue eighty! HUT!",
  "q.hard.green19": "Green nineteen! Green nineteen... HUT! HUT!",
  "q.hard.black42": "Black forty-two... SET! HUT!",
  "q.cadence.green19": "Green nineteen, set hut!",
  "q.cadence.blue80": "Blue eighty, hut!",
  "q.spike": "Clock it, clock it!",
};
for (const [text, id] of Object.entries(BARK_CLIPS)) add(qb, id, { text: BARK_SAY[id] || text });
// Kokoro swallows the opening vowel of a line that starts with "O"; read it
// after a lead-in word and keep only the call.
qb.set("q.dummy.omaha", { say: "Omaha! Omaha!", pre: "Go ", post: "" });
// Audibles at the line, in each playbook's code (qb/js/sim/audible-codes.js):
// the kill word twice ("Can, can!") and a code twice ("Denver! Denver!"),
// every candidate, so the clean ones can be picked. Words already recorded
// alias the existing clip.
const ALREADY = { kill: "q.kill", check: "q.check" };
const spoken = (w) => w.replace(/\d+/g, (n) => num(+n));
for (const book of Object.values(CODE_BOOKS)) {
  for (const w of book.kill) {
    const id = qbIds.killWord(w);
    if (ALREADY[slug(w)]) add(qb, id, { alias: ALREADY[slug(w)] });
    else add(qb, id, { text: `${cap(spoken(w))}, ${spoken(w).toLowerCase()}!` });
  }
  for (const w of book.codes) add(qb, qbIds.code(w), { text: `${cap(spoken(w))}! ${cap(spoken(w))}!` });
}
add(qb, "q.hut.2", { text: "Hut!" });
add(qb, "q.hut.3", { text: "Hut!" });
add(qb, "q.set", { text: "Set!" });

// The QB relays the coach's call in the huddle in his own voice: the same
// vocabulary as "r.*" clips (relayId in qb/js/audio/plan.js), without down and
// distance, which he doesn't repeat.
const relay = [...coach].filter(([id]) => !/^c\.(down|togo)\./.test(id)).map(([id, e]) => [`r.${id.slice(2)}`, e]);

const out = [
  ...[...coach].map(([id, e]) => ({ id, voice: "coach", ...e })),
  ...relay.map(([id, e]) => ({ id, voice: "relay", ...e })),
  ...[...qb].map(([id, e]) => ({ id, voice: "qb", ...e })),
];
process.stdout.write(JSON.stringify(out, null, 1) + "\n");
process.stderr.write(`${coach.size} coach clips, ${relay.length} relay clips, ${qb.size} QB clips; every call covered\n`);
