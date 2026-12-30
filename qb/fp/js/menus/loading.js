// The wait before a game, and the sheet a long wait puts up.
import { h, svg, icon, key, button, wearVars, mark, legend, pips, timeouts, level, fieldStrip, teamTag } from "./kit.js";
import { loadProgress } from "./bridge.js";
import { bookCard, dateText, gameState, matchup, situationGroups, screenRulesFor } from "./model.js";
import { SCREEN_TIP } from "../hud/screen-card-model.js";

// ------------------------------------------------------------ tips

// [title, words, keys]. A tip with keys is for a keyboard; `touch` tips are
// for fingers. Words read whole without their keys.
const SHARED = [
  ["Read the safeties", "One deep or two tells you most of what the coverage can be."],
  ["Throw on time", "The ball should be out as the receiver breaks, before the window closes."],
  ["Point the Mike", "Set your protection on the right linebacker and the line picks up the blitz."],
  ["Climb the pocket", "A small step up buys time when the rush comes around the edge."],
  ["Throw with the flow", "On the run, a short throw the way you're moving is your best bet."],
  ["Trust a clean pocket", "Stay in and finish your reads. Leaving before pressure comes costs you."],
  ["Live for the next down", "A throwaway grades better than a sack or a forced throw."],
  ["Take what they give", "When the deep routes are covered, a short completion keeps the drive alive."],
  ["Beat the blitz", "When more rushers come than you can block, get the ball out fast."],
  ["The throw is graded", "On schedule, a good ball that gets dropped keeps its grade. Off schedule, only a catch earns extra."],
];
const KEYS = [
  ["Lob it over the top", "Hold the click on a receiver, or add Shift, to drop the ball in over a defender.", ["Shift"]],
  ["Throw by key", "Each receiver has a number. Press it to throw, and add Shift for a lob.", ["1–6"]],
  ["Take the checkdown", "One key finds your checkdown when nothing downfield is open.", ["C"]],
  ["Live for the next down", "Throw it away under pressure. That grades better than a sack or a forced throw.", ["T"]],
  ["Escape the rush", "When the rush comes, hold a direction to break out of the pocket. You can still throw on the run.", ["W", "A", "S", "D"]],
  ["Take a small step", "A quick tap of a direction makes a small adjustment in the pocket.", ["W", "A", "S", "D"]],
  ["Assisted scramble", "Rather pick from a menu? Assisted scramble slows time while you choose a way out.", ["E"]],
  ["Tuck it and run", "Scrambled out and see a lane? This key tucks the ball so you can run.", ["E"]],
  ["Beat the line", "A throw you start before crossing the line still goes. Past the line, you're a runner."],
  ["Point the Mike", "Right-click a defender or press the key, and the line sets its protection on him.", ["M"]],
  ["Slide the protection", "Before the snap, shift your line toward the side you expect pressure from.", ["Q", "E"]],
  ["Change the call", "Don't like the look? Audible at the line and pick another play.", ["A"]],
  ["Study the play", "Hold Tab at the line for a bigger look at the play card.", ["Tab"]],
  ["Hear it again", "Missed the call? Have it repeated before the snap.", ["R"]],
  ["Switch the camera", "Move between the helmet view and the film camera at any time.", ["V"]],
  ["Keep an extra blocker", "Max protect holds another man in to buy time for a deep shot.", ["P"]],
];
const TOUCH = [
  ["Lob it over the top", "Hold a receiver's tag, then let go, to drop the ball in over a defender."],
  ["Find the man off screen", "Tap the tag at the edge of the screen to throw to a receiver out of view."],
  ["Call off a lob", "Holding a tag and changed your mind? Drag away to cancel the throw."],
  ["Live for the next down", "Tap Throw away under pressure. That grades better than a sack or a forced throw."],
  ["Adjust at the line", "Tap Adjust before the snap for protection, audibles and calls."],
  ["Study the play", "Tap the play card before the snap for a bigger look at the routes."],
  ["Look around", "Drag on the field to scan the coverage before you throw."],
];
// How a touch player moves, with the stick shown or hidden.
const MOVING = {
  stick: [
    ["Escape the rush", "When the rush comes, a longer drag on the stick breaks you out of the pocket. You can throw on the run."],
    ["Take a small step", "Drag the stick a short way, briefly, for a small adjustment in the pocket."],
    ["Assisted scramble", "Rather pick from a menu? Tap Scramble to slow time and choose a way out."],
    ["Tuck it and run", "Scrambled out and see a lane? Tap Run to tuck the ball and take off."],
    ["Beat the line", "A throw you start before crossing the line still goes. Past the line, you're a runner."],
  ],
  bare: [["Escape the rush", "Tap Scramble for an assisted scramble. Pick a way out of the pocket or Run to take off."]],
};
const DAILY = {
  keys: [
    ["Watch the replay", "After the whistle, scrub the All-22 to see who was open.", ["←", "→"]],
    ["Learn from the tape", "The teach tape after a play walks you through the read.", ["R"]],
    ["See the breakdown", "Open the breakdown after a snap to see how the decision was graded.", ["B"]],
  ],
  touch: [
    ["Watch the replay", "After the whistle, drag along the replay timeline to see who was open."],
    ["Learn from the tape", "Tap Teach tape after a play to walk through the read."],
    ["See the breakdown", "Tap Breakdown after a snap to see how the decision was graded."],
  ],
  any: [["Same five for everyone", "Everyone on your playbook gets the same five snaps today."]],
};
const CHASE = {
  keys: [
    ["Stop the clock", "Call a timeout after a play that ends in bounds.", ["O"]],
    ["Spike it", "A spike costs a down and stops a running clock.", ["X"]],
    ["Mind the tempo", "Hurry-up saves seconds between plays. This key switches between hurry-up and the huddle.", ["T"]],
  ],
  touch: [
    ["Stop the clock", "Tap Timeout after a play that ends in bounds."],
    ["Spike it", "Tap Spike to give up a down and stop a running clock."],
    ["Mind the tempo", "Hurry-up saves seconds between plays. Tap Tempo to switch between hurry-up and the huddle."],
  ],
  any: [
    ["Use the sideline", "Late in either half, getting out of bounds stops the clock."],
    ["Avoid the sack", "An incompletion stops the clock. A sack keeps it running and costs yards."],
  ],
};
const KICK = {
  keys: [["Send out the kicker", "Once you're in range, the field goal button shows the distance and the odds.", ["G"]]],
  touch: [["Send out the kicker", "Once you're in range, tap the field goal button. It shows the distance and the odds."]],
  any: [["Get in range", "You don't need the end zone. Move the chains, protect the ball and set up the kick."]],
};
const COMEBACK = {
  any: [
    ["Score fast", "You need the ball back, so every second you save on this drive counts on the next."],
    ["Know the math", "A touchdown and a two-point try is worth eight. Plan your scores around it."],
  ],
};
const HOLD = {
  keys: [
    ["Take a knee", "When the clock is short enough, kneel it out and end the game.", ["N"]],
    ["Slow it down", "Stay in the huddle between plays to run more time off the clock.", ["T"]],
  ],
  touch: [
    ["Take a knee", "When the clock is short enough, tap Kneel to end the game."],
    ["Slow it down", "Keep Tempo on Huddle to run more time off the clock between plays."],
  ],
  any: [
    ["Stay in bounds", "A catch in the middle of the field keeps the clock running."],
    ["Protect the football", "With the lead, an interception hurts more than a punt."],
    ["One more first down", "Moving the chains makes them spend timeouts to stop the clock."],
  ],
};

const mixIn = (lists) => {
  const out = [];
  const seen = new Set();
  for (let i = 0; lists.some((l) => i < l.length); i++) {
    for (const l of lists) {
      const t = l[i];
      if (t && !seen.has(t[0])) {
        seen.add(t[0]);
        out.push(t);
      }
    }
  }
  return out;
};

// The tips for a device and a kind of game, the most fitting first.
export function tipsFor({ touch = false, kind = "", situation = null, stick = true, screens = screenRulesFor() } = {}) {
  const shared = screens ? [...SHARED, SCREEN_TIP] : SHARED;
  const dev = touch ? "touch" : "keys";
  const of = (set) => [...(set[dev] || []), ...(set.any || [])];
  const general = touch ? [...TOUCH.slice(0, 3), ...(stick ? MOVING.stick : MOVING.bare), ...TOUCH.slice(3)] : KEYS;
  if (kind === "situation") {
    const group = situation && situation.group;
    const kick = !!situation && /field goal/i.test(situation.need || "");
    const none = !!situation && situation.ours === 0;
    const own = group === "run-out" ? of(HOLD).filter((t) => !(situation.theirs === 0 && t[0] === "One more first down")) : [...(kick ? of(KICK) : []), ...(group === "comeback" ? of(COMEBACK) : []), ...of(CHASE)].filter((t) => !(none && t[0] === "Stop the clock"));
    return [...own.slice(0, 3), ...mixIn([general, own.slice(3), shared]).filter((t) => !own.slice(0, 3).some((o) => o[0] === t[0]))];
  }
  if (kind === "daily") return mixIn([general, of(DAILY), shared]);
  return mixIn([general, shared]);
}

// ------------------------------------------------------------ what is coming

const HOLD_MS = 240; // a wait shorter than this, with the stadium up, shows nothing
const ENTER_MS = 420;
const CHAIN_MS = 600; // a wait this soon after another carries on from it
const TIP_MS = 7000;
const DONE_MS = 1200;

let chain = null;
let tipTurn = Math.floor(Date.now() / 60000);
const books = new Map();

const safely = (fn, or = null) => {
  try {
    const v = fn();
    return v === undefined ? or : v;
  } catch {
    return or;
  }
};
const media = (q) => typeof matchMedia === "function" && matchMedia(q).matches;
const calm = () => media("(prefers-reduced-motion: reduce)");
const now = () => (typeof performance === "object" ? performance.now() : Date.now());

function stadiumUp(pic) {
  return safely(() => {
    if (!pic || pic.building || loadProgress(pic)) return false;
    const st = pic.stats();
    return !!(st && st.players && st.players.ready);
  }, false);
}

function bookOf(id) {
  if (!id) return null;
  if (!books.has(id)) {
    books.set(
      id,
      safely(() => {
        const b = bookCard(id);
        return { name: b.name };
      })
    );
  }
  return books.get(id);
}

const played = (g) => (g && Array.isArray(g.snaps) ? g.snaps.length : 0);
const sameGame = (g, about) => {
  if (!g || !about) return false;
  const sit = about.situation;
  if (about.kind === "situation" || sit) return g.mode === "situation" && !!g.situation && (!sit || g.situation.id === sit.id);
  return g.mode === "daily";
};

// Everything the screen says, worked out from what it was given.
export function loadFacts({ text = "", about = null, info = null, fromMenu = false } = {}) {
  const g = info && info.inGame ? info.game : null;
  const ours = sameGame(g, about) && !!(info.app && info.app.state);
  const card = (about && about.situation) || null;
  const kind = about ? about.kind || (card ? "situation" : "") : "";
  const under = !!g && played(g) > 0 && !/today's five/i.test(text);
  // A Daily started from a menu, before its first snap is up.
  const start = about && about.start && info && info.app && !info.app.state ? about.start : null;
  const made = !!start && !!g && g !== start.after && sameGame(g, about);
  let live = null;
  if (start) {
    if (made) live = played(g) > 0 ? safely(() => gameState(g, info.theme, info.dateKey)) : null;
    else if (start.resume) live = { ...start.resume, kind: "daily", over: about.over };
  } else if (under && (ours || (sameGame(g, about) && !fromMenu && /next snap|reading/i.test(text)))) live = safely(() => gameState(g, info.theme, info.dateKey));
  const light = !!live && !fromMenu && !start;
  let m = (about && about.match) || null;
  if (m && !(m.us && m.them)) m = null;
  if (!m && card && card.us && card.them) m = { us: card.us, them: card.them, joiner: "vs" };
  const facts = { mode: !about ? "bare" : light ? "light" : card ? "situation" : m ? "daily" : "plain", kind, about, m, card, live: null, book: null, date: "" };
  if (live) facts.live = live;
  if (card) {
    const moved = live && live.kind === "situation";
    facts.board = moved
      ? { us: live.us.points, them: live.them.points, clock: live.clock, period: live.period, down: live.down, ball: live.ball, los: live.los, ours: live.ours, theirs: live.theirs, need: live.need !== card.need ? live.need || "" : live.us.points === card.us.points && live.them.points === card.them.points ? card.need : "" }
      : { us: card.us && card.us.points, them: card.them && card.them.points, clock: card.clock, period: card.period, down: card.down, ball: card.ball, los: card.los, ours: card.ours, theirs: card.theirs, need: card.need };
  }
  if (info && kind === "daily") {
    const id = (ours && g.options && g.options.playbook) || info.book;
    facts.book = bookOf(id);
    facts.date = info.dateKey ? dateText((ours && g.options && g.options.dateKey) || about.dateKey || info.dateKey, { weekday: true }) : "";
  }
  return facts;
}

// ------------------------------------------------------------ drawing

const has = (v) => v !== null && v !== undefined && v !== "";
const SKY_ICON = { rain: "rain", snow: "snow", wind: "wind" };

// Yard lines running off toward the horizon.
function turf() {
  const el = svg("svg", { class: "ld-turf", viewBox: "0 0 1600 500", preserveAspectRatio: "none", "aria-hidden": "true" });
  let d = "";
  for (let i = -12; i <= 12; i++) d += `M${800 + i * 46} 0L${800 + i * 190} 500`;
  for (const y of [40, 95, 170, 270, 400]) d += `M0 ${y}H1600`;
  el.append(svg("path", { d, "vector-effect": "non-scaling-stroke" }));
  return el;
}

function ground(m) {
  const half = (t, side) => h("div", { class: `ld-half ld-half-${side}`, vars: t ? wearVars(t) : null }, h("i", { class: "ld-half-fill" }), h("i", { class: "ld-half-edge" }));
  return h("div", { class: "ld-ground", "aria-hidden": "true" }, half(m && m.us, "a"), half(m && m.them, "b"), turf(), h("i", { class: "ld-veil" }));
}

function side(t, which, f) {
  const b = f.board;
  const mine = which === "a";
  const code = t.code || "";
  const name = t.name || t.city || "";
  const where = f.m && typeof f.m.road === "boolean" && !f.card ? (mine !== f.m.road ? "Home" : "Away") : "";
  const tag = h("span", { class: "ld-tag" }, h("em", { text: mine ? "You" : "Opponent" }), where ? h("span", { text: where }) : null);
  if (b) {
    const pts = mine ? b.us : b.them;
    const left = mine ? b.ours : b.theirs;
    return h(
      "div",
      { class: `ld-side ld-side-${which}`, vars: wearVars(t) },
      tag,
      h("b", { class: "ld-points", text: has(pts) ? String(pts) : "–" }),
      h("div", { class: "ld-name" }, code ? teamTag(t) : null, h("span", { text: name })),
      has(left) ? h("div", { class: "ld-tos" }, timeouts(left, mine ? "You" : "Them"), h("span", { "aria-hidden": "true", text: `${left} ${left === 1 ? "timeout" : "timeouts"}` })) : null
    );
  }
  return h(
    "div",
    { class: `ld-side ld-side-${which}`, vars: wearVars(t), "data-long": code.length > 3 ? "" : null },
    tag,
    h("b", { class: "ld-code", text: code || name }),
    code && name ? h("div", { class: "ld-name" }, h("span", { text: name })) : null
  );
}

function middle(f) {
  const b = f.board;
  if (b) return h("div", { class: "ld-clock" }, h("span", { class: "ld-period", text: b.period || "" }), h("b", { text: b.clock || "" }), b.down ? h("span", { class: "ld-down", text: b.down }) : null);
  return h("div", { class: "ld-vs" }, h("span", { text: (f.m && f.m.joiner) || "vs" }));
}

// A clear sky.
const clearSky = () => svg("svg", { class: "qm-icon", viewBox: "0 0 24 24", "aria-hidden": "true" }, svg("path", { d: "M11 4l1.9 5.1L18 11l-5.1 1.9L11 18l-1.9-5.1L4 11l5.1-1.9zM18.5 15v5M16 17.5h5" }));
const fact = (glyph, label, value) => (value ? h("div", { class: "ld-fact" }, glyph ? icon(glyph) : clearSky(), h("div", {}, h("span", { text: label }), h("b", { text: value }))) : null);

function below(f) {
  if (f.board) {
    const b = f.board;
    const c = f.card;
    const spot = has(b.los) ? h("div", { class: "ld-spot" }, h("div", { class: "ld-spot-words" }, h("span", { text: "Ball" }), h("b", { text: b.ball || "" }), h("em", { text: `${Math.max(1, 100 - Math.round(b.los))} ${100 - Math.round(b.los) === 1 ? "yard" : "yards"} to go` })), fieldStrip(b.los, f.m.us, f.m.them)) : null;
    return h(
      "div",
      { class: "ld-goal" },
      b.need ? h("div", { class: "ld-need" }, h("span", { text: "You need" }), h("b", { text: b.need })) : null,
      spot,
      c.difficulty ? h("div", { class: "ld-hard" }, h("span", { text: "Difficulty" }), level(c.difficulty, c.level || "")) : null
    );
  }
  const m = f.m || {};
  const live = f.live && f.live.kind === "daily" ? f.live : null;
  const snaps = f.kind === "daily" ? h("div", { class: "ld-fact ld-fact-snaps" }, h("div", {}, h("span", { text: live ? `Snap ${live.snap} of ${live.total}` : "Five snaps" }), pips(live ? live.marks : ["next", "open", "open", "open", "open"]))) : null;
  const row = [
    fact(m.time === "night" ? "moon" : "sun", "Kickoff", m.kickoff),
    m.kickoff ? fact(SKY_ICON[m.weather] || null, "Weather", m.sky) : null,
    f.book ? fact("book", "Playbook", f.book.name) : null,
    snaps,
  ].filter(Boolean);
  return row.length ? h("div", { class: "ld-facts" }, row) : null;
}

function heading(f) {
  const a = f.about;
  const group = f.card && situationGroups.find((g) => g.id === f.card.group);
  const title = a.title || "";
  return h(
    "div",
    { class: "ld-head" },
    h("p", { class: "ld-kicker" }, a.over ? h("span", { class: "ld-flag", text: a.over }) : null, group ? h("span", { text: group.name }) : f.date ? h("span", { text: f.date }) : null),
    h("p", { class: "ld-title", "data-long": title.length > 20 ? "" : null, text: title })
  );
}

// A play drawn by hand for a wait with nothing named.
function sketch() {
  const el = svg("svg", { class: "ld-sketch", viewBox: "0 0 640 300", "aria-hidden": "true" });
  el.append(svg("path", { class: "ld-sk-los", d: "M20 210H620" }));
  const routes = ["M90 214V120L150 60", "M200 224V150H310", "M440 224V110L516 44", "M560 214V170H612", "M362 262C400 262 410 250 410 232"];
  routes.forEach((d, i) => el.append(svg("path", { class: i === 2 ? "ld-sk-lead" : "ld-sk-route", d })));
  el.append(svg("path", { class: "ld-sk-tip", d: "M530 32l-6 24-16-18z" }));
  for (const x of [272, 296, 320, 344, 368]) el.append(svg("circle", { class: "ld-sk-man", cx: x, cy: 226, r: 9 }));
  for (const [x, y] of [[90, 226], [200, 236], [440, 236], [560, 226], [320, 270], [352, 262]]) el.append(svg("circle", { class: x === 440 ? "ld-sk-man ld-sk-hot" : "ld-sk-man", cx: x, cy: y, r: 10 }));
  return el;
}

function stage(f) {
  if (f.mode === "bare") {
    return h("div", { class: "ld-stage" }, sketch(), h("div", { class: "ld-hero" }, h("b", { text: "QB1" }), h("span", { text: "First Person" })));
  }
  return h("div", { class: "ld-stage" }, heading(f), f.m ? h("div", { class: "ld-match" }, side(f.m.us, "a", f), middle(f), side(f.m.them, "b", f)) : null, f.m ? below(f) : null);
}

function lightHead(f) {
  const l = f.live;
  const m = f.m;
  if (l.kind === "situation") {
    return h(
      "div",
      { class: "ld-lite-top" },
      h("div", { class: "ld-lite-score" }, teamTag(l.us), h("b", { text: String(l.us.points) }), h("i", { text: "–" }), h("b", { text: String(l.them.points) }), teamTag(l.them)),
      h("div", { class: "ld-lite-words" }, h("b", { text: [l.clock, l.period].filter(Boolean).join(" · ") }), h("span", { text: [l.down, l.ball].filter(Boolean).join(" · ") || l.title }))
    );
  }
  return h(
    "div",
    { class: "ld-lite-top" },
    h("div", { class: "ld-lite-words" }, h("span", { text: l.over }), h("b", { text: `Snap ${l.snap} of ${l.total}` })),
    pips(l.marks),
    m ? h("div", { class: "ld-lite-score" }, teamTag(m.us), h("i", { text: m.joiner }), teamTag(m.them)) : null
  );
}

// ------------------------------------------------------------ the wait

// Whether a wait now carries on from `c`. One taken down in this same tick
// hasn't been noticed gone yet.
const follows = (c, t) => c.el.isConnected || (c.goneAt === null ? !!c.seen : t - c.goneAt < CHAIN_MS);

function onScreen() {
  const o = document.querySelector("[data-overlay]");
  return o && !o.hidden ? o.firstElementChild : null;
}

function tipBox() {
  const title = h("b");
  const keys = h("span", { class: "ld-keys" });
  const words = h("p");
  const body = h("div", { class: "ld-tip-body" }, h("div", { class: "ld-tip-head" }, title, keys), words);
  const el = h("div", { class: "ld-tip", "aria-live": "off" }, h("span", { class: "ld-tip-mark", "aria-hidden": "true", text: "Tip" }), body);
  return {
    el,
    show([t, w, k], turn) {
      title.textContent = t;
      words.textContent = w;
      keys.replaceChildren(...(k || []).map((c) => key(c)));
      if (turn && !calm() && body.animate) body.animate([{ opacity: 0, transform: "translateY(6px)" }, { opacity: 1, transform: "none" }], { duration: 280, easing: "ease-out" });
    },
  };
}

// `about`: { over, title, match, kind, situation } for what is being made ready, or null.
export function loadingView({ text, about, picture = null, info = null }) {
  const t0 = now();
  const pic = () => (picture ? safely(picture) : null);
  const before = onScreen();
  const prev = chain;
  const chained = !!prev && follows(prev, t0);
  const fromSlow = !!prev && !!prev.slow && prev.slow.isConnected;
  const fromMenu = chained ? prev.fromMenu : fromSlow ? prev.fromMenu : !!before && !!before.dataset && !!before.dataset.top && before.dataset.top !== "pause" && before.dataset.kind !== "pause";
  let f = safely(() => loadFacts({ text, about, info, fromMenu })) || { mode: "bare", kind: "", about: null, m: null };
  // One wait after another keeps the look it began with.
  if ((chained || fromSlow) && prev.mode !== "light" && f.mode === "light") f = safely(() => loadFacts({ text, about, info, fromMenu: true })) || f;

  const up = stadiumUp(pic());
  const c = chained || fromSlow ? { ...prev, slow: null, goneAt: null, seen: false } : { at: t0, wait: up ? HOLD_MS : 0, most: 0, known: false, doneAt: null, tipAt: t0, fromMenu, goneAt: null };
  if (fromSlow) {
    c.wait = 0;
    c.at = t0 - ENTER_MS * 2;
  }
  if (!chained && !fromSlow) tipTurn++;
  c.mode = f.mode;
  c.facts = f;
  const since = t0 - c.at; // how far into this run of waits
  const still = since > c.wait + ENTER_MS;

  const words = h("p", { class: "ld-words", text });
  const share = h("b", { class: "qm-load-share", hidden: true });
  const fill = h("i", { class: "ld-fill" });
  const bar = h("div", { class: "ld-bar", "aria-hidden": "true" }, fill, h("i", { class: "ld-run" }));
  const wait = h("div", { class: "ld-wait" }, h("div", { class: "ld-status" }, h("span", { class: "ld-pulse", "aria-hidden": "true" }, h("i"), h("i"), h("i")), words, share), bar);
  const tip = tipBox();

  const vars = { "--ld-wait": `${Math.round(c.wait - since)}ms`, "--ld-phase": `${-Math.round(since % 1600)}ms` };
  if (f.m) Object.assign(vars, wearVars(f.m.us, "--a"), wearVars(f.m.them, "--b"));
  const el = h("div", { class: "tv-loading ld", role: "status", "data-ld": f.mode, "data-ld-enter": still ? "none" : c.wait ? "late" : "now", "data-ld-clear": f.mode === "light" && up ? "" : null, vars });
  c.el = el;
  chain = c;

  const drawn = safely(() => {
    if (f.mode === "light") return [h("div", { class: "ld-dim", "aria-hidden": "true" }), h("div", { class: "ld-lite" }, lightHead(f), wait, tip.el)];
    return [ground(f.m), h("div", { class: "ld-top" }, f.mode === "bare" ? null : mark()), stage(f), h("div", { class: "ld-foot" }, tip.el, wait)];
  });
  el.append(...(drawn || [ground(null), h("div", { class: "ld-top" }), h("div", { class: "ld-stage" }), h("div", { class: "ld-foot" }, tip.el, wait)]));

  // Tips follow the device in use.
  const touchNow = () => (info && info.app ? !!info.app.touch : document.body.classList.contains("touch") || media("(hover: none) and (pointer: coarse)"));
  let touch = touchNow();
  const stickOn = () => safely(() => globalThis.fpControls.get("touchStick") !== false, true);
  const list = () => tipsFor({ touch, kind: f.kind, situation: f.card, stick: stickOn() });
  let tips = list();
  // A situation opens on one of its own tips.
  const pick = () => tips[((f.kind === "situation" ? tipTurn % 2 : tipTurn) + (c.turns || 0)) % tips.length];
  tip.show(pick(), false);

  // With motion reduced the hold is kept by hand.
  let holdTimer = 0;
  if (!still && c.wait - since > 0 && calm()) {
    el.setAttribute("data-ld-hold", "");
    holdTimer = setTimeout(() => el.removeAttribute("data-ld-hold"), c.wait - since);
  }

  let shown = "";
  const paint = () => {
    const state = !c.known ? "run" : c.doneAt === null ? "known" : now() - c.doneAt < DONE_MS ? "known" : "done";
    const pct = `${Math.round(c.most * 100)}%`;
    const sig = `${state}${pct}`;
    if (sig === shown) return;
    shown = sig;
    bar.dataset.state = state;
    el.dataset.ldBar = state;
    fill.style.transform = `scaleX(${(c.known ? c.most : 0).toFixed(3)})`;
    share.hidden = state !== "known";
    share.textContent = state === "known" ? pct : "";
  };
  const say = (s) => {
    if (words.textContent !== s) words.textContent = s;
  };
  const follow = () => {
    const at = pic();
    const p = picture ? loadProgress(at) : null;
    if (p) {
      // A second build after the first has finished is followed afresh.
      if (c.doneAt !== null && p.share < 1) c.most = 0;
      c.doneAt = null;
      c.known = true;
      c.most = Math.max(c.most, p.share);
      say(p.words ? `${p.words}…` : text);
    } else if (c.known && at && at.isNew === false) {
      // The player left the new renderer part way, so its load never finished.
      c.known = false;
      c.most = 0;
      c.doneAt = null;
      say(text);
    } else if (c.known) {
      // The renderer is done. A frame or a snap may still be to come.
      if (c.doneAt === null) {
        c.most = 1;
        c.doneAt = now();
      }
      say(text);
    }
    paint();
  };
  follow();

  let timer = 0;
  let watch = null;
  const stop = () => {
    clearTimeout(timer);
    clearTimeout(holdTimer);
    if (watch) watch.disconnect();
    if (c.goneAt === null) c.goneAt = now();
  };
  let seen = false;
  const see = () => {
    if (seen || !el.isConnected) return;
    seen = c.seen = true;
    if (typeof MutationObserver === "function" && el.parentNode && el.parentNode.parentNode) {
      watch = new MutationObserver(() => !el.isConnected && stop());
      watch.observe(el.parentNode.parentNode, { childList: true });
    }
  };
  // (The caller puts it on the page straight after.)
  if (typeof queueMicrotask === "function") queueMicrotask(see);
  const tick = () => {
    if (!el.isConnected) {
      if (seen || now() - t0 > 2000) return stop();
      timer = setTimeout(tick, 100);
      return;
    }
    see();
    follow();
    const tch = touchNow();
    if (tch !== touch) {
      touch = tch;
      tips = list();
      tip.show(pick(), false);
    } else if (now() - c.tipAt > TIP_MS) {
      c.tipAt = now();
      c.turns = (c.turns || 0) + 1;
      tip.show(pick(), true);
    }
    timer = setTimeout(tick, 120);
  };
  timer = setTimeout(tick, 0);
  return el;
}

// What the menus know about the game, for the sheet below.
let known = () => null;
export const knowFor = (info) => (known = info);

// The wait this sheet interrupts, if one was just up.
const interrupted = () => !!chain && (follows(chain, now()) || (!!chain.slow && chain.slow.isConnected));

function slowBand() {
  const info = safely(() => known());
  const f = interrupted() ? chain.facts : null;
  let m = f && f.m;
  let what = f && f.about ? f.about.title : "";
  // (A sheet can also come up in the middle of play.)
  if (!m && info && info.inGame && info.game) {
    const g = safely(() => gameState(info.game, info.theme, info.dateKey));
    if (g) {
      m = g.kind === "situation" ? { us: g.us, them: g.them } : g.match;
      what = what || g.title;
    } else if (info.theme) m = safely(() => matchup(info.theme, info.game.weather));
  }
  if (m && !(m.us && m.them)) m = null;
  const half = (t, s) => h("div", { class: `ld-band-${s}`, vars: t ? wearVars(t) : null }, t ? h("b", { text: t.code || t.city || "" }) : null);
  return { m, what, el: h("div", { class: "ld-band", "aria-hidden": "true", "data-bare": m ? null : "" }, half(m && m.us, "a"), half(m && m.them, "b"), h("span", { class: "ld-band-icon" }, icon("clock"))) };
}

// The sheet a long wait puts up. Its body comes from the shared slow-build
// code, and the new renderer may swap buttons in it.
export function slowSheet(title, close, ...body) {
  const shut = button({ cls: "qm-round qm-dialog-x", glyph: "close", nav: "close", sound: "back", "aria-label": "Close", go: close });
  const band = safely(slowBand) || { m: null, what: "", el: h("span", { class: "qm-dialog-icon" }, icon("clock")) };
  for (const n of body) if (n && n.classList && n.classList.contains("tv-slow-actions")) n.setAttribute("data-nav-list", "x");
  const el = h(
    "section",
    { class: "qm-dialog qm-slow ld-slow", role: "dialog", "aria-modal": "true", "aria-label": title, tabindex: "-1", vars: band.m ? { ...wearVars(band.m.us, "--a"), ...wearVars(band.m.them, "--b") } : null },
    band.el,
    h("div", { class: "ld-bar ld-slow-bar", "aria-hidden": "true", "data-state": "run" }, h("i", { class: "ld-run" })),
    h("div", { class: "ld-slow-head" }, band.what ? h("p", { class: "ld-slow-what", text: band.what }) : null, h("h2", { text: title })),
    ...body,
    shut,
    legend([[["←", "→"], "Move"], ["Enter", "Select"], ["Esc", "Close"]])
  );
  if (interrupted()) {
    chain.slow = el;
    if (chain.goneAt === null) chain.goneAt = now();
  }
  return el;
}
