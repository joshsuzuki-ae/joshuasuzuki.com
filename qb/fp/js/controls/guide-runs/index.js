// Tips for the plays that aren't a plain dropback pass: called runs, run-pass
// options, bootlegs, screens and deep play action. Each is explained once,
// before the snap, the first time it is called. While the guide's lessons
// run, the same card stands in for the throw lesson's card and keeps its
// controls. The lob and move lessons keep theirs.
// (See ../guide-tips.js and ../guide-kit.js.)
import { CONCEPTS } from "../../../../js/sim/offense.js";
import { dropClass } from "../../../../js/app/play-moment.js";
import { cap, how, snapAct } from "../guide-kit.js";
import { RULE_TIP, OPTION_TIP, ruledScreen, ruleAbout, optionMan, firstRpoRule } from "../guide-screen.js";

const PACK = "runs";
export const TUNING = Object.freeze({
  hold: 8, // seconds a card of its own stays
  atLine: 5, // ...and at least this long at the line when it began in the huddle
  brief: 5, // seconds an RPO's rule card stays at the line on a running clock
  quiet: 1.4, // seconds the lessons must have been quiet at the line
  deep: 2, // shortest drop that counts as deep play action
});

// Plays met seldom enough that the first meeting shouldn't be passed over.
const RARE = new Set(["run", "rpo", "boot", "screen", RULE_TIP, OPTION_TIP]);
const RANK = { run: 6, rpo: 6, boot: 5, screen: 5, [RULE_TIP]: 5, [OPTION_TIP]: 5, playaction: 2 };
// The longest RPO mesh the card fits, on the earlier and the measured clock.
export const MESH = { most: 1, measured: 1.6 };
const BLOCKS = new Set(["block", "stalk", "mesh"]);

// What is special about the play called, from the call alone. Null for an
// ordinary pass or a play these words wouldn't fit.
export function specialOf(s) {
  const p = callOf(s);
  return p && p.id === "screen" && ruledScreen(s) ? { ...p, ruled: true } : p;
}

function callOf(s) {
  const d = s && s.drop;
  if (!d || !s.dropKey) return null;
  if (d.run) return { id: "run", called: !s.killed && !s.audibled };
  if (d.option || s.noPass) return null;
  const reads = s.reads || [];
  if (!reads.length) return null;
  const c = s.playDef || CONCEPTS[s.concept] || {};
  const man = (r) => (s.byId && s.byId[r.id]) || null;
  if (d.rpo) {
    if (!(d.mesh < (d.was !== undefined ? MESH.measured : MESH.most))) return null;
    return { id: "rpo", shovel: !!d.shovel, ...(d.mesh >= MESH.most ? { long: true } : null) };
  }
  if (d.boot) {
    const side = c.bootSide ? Math.sign(c.bootSide * s.dir) : 0;
    return side && d.fake ? { id: "boot", side } : null;
  }
  if (c.family === "screen") {
    const p = reads.length === 1 ? man(reads[0]) : null;
    if (!p) return null;
    const others = (s.offense || []).some((q) => q !== p && q.pos !== "OL" && q.pos !== "QB" && q.routeKey && !BLOCKS.has(q.routeKey));
    if (others) return null;
    if (p.routeKey === "bubble" && !c.olRelease) return { id: "screen", kind: "bubble" };
    if (p.routeKey !== "screen") return null;
    if (p.pos === "RB") return { id: "screen", kind: "back" };
    if (p.pos === "TE") return { id: "screen", kind: "end" };
    return null;
  }
  if (d.fake && dropClass(d) >= TUNING.deep && c.family === "playaction" && !c.trick) return { id: "playaction" };
  return null;
}

// The rule's own card on an RPO with a bubble or a shovel in it.
const optionTip = (p, s) => (p && p.id === "rpo" && ruledScreen(s) ? { id: OPTION_TIP, kind: p.shovel ? "shovel" : "rpo", who: optionMan(s), ruled: true } : null);
// The first RPO's own card, carrying that rule.
const withRule = (p, o) => ({ ...p, kind: o.kind, who: o.who });

const sigOf = (p) => (p ? Object.values(p).join("|") : "");

// The lesson of the guide's whose card this tip may stand in for.
function lessonFor(p, core) {
  if (!p || !core || core.mode !== "card") return null;
  if (p.id === "run") return core.id === "snap" && core.special === "run" ? "snap" : null;
  if (p.id === "rpo" || p.id === OPTION_TIP) return core.id === "throw" || (core.id === "snap" && core.special === "rpo") ? core.id : null;
  // Lobbing or stepping around sits badly with a screen's or a bootleg's advice.
  return core.id === "throw" ? "throw" : null;
}

// The words about the play itself: eyebrow, icon, title, text for a card of
// its own, and `how` for the row of a card that also teaches the throw.
function about(p) {
  if (p.id === RULE_TIP) return ruleAbout(p.kind, true);
  if (p.id === OPTION_TIP) return ruleAbout(p.kind, true, p.who);
  if (p.id === "rpo" && p.kind) {
    // The title already offers the handoff.
    const said = firstRpoRule(p.kind, p.who);
    return { ...about({ ...p, kind: "" }), text: said, short: said, ...(p.shovel ? { how: "him at once" } : { title: "Pass or hand off", how: "a receiver at once" }) };
  }
  if (p.ruled) return ruleAbout(p.kind);
  switch (p.id) {
    case "run":
      return { eyebrow: "Run play", icon: "run", title: "This one's a run", text: "Just snap it. You hand off automatically and your back runs." };
    case "rpo": {
      const span = p.long ? "about a second" : "under a second";
      return p.shovel
        ? { eyebrow: "Shovel option", icon: "swap", title: "Flip it or hand off", text: `Your target crosses underneath. Decide in ${span}.`, short: `Decide in ${span}.`, how: "him at once. Otherwise you hand off." }
        : { eyebrow: "Run-pass option", icon: "swap", title: "Pass fast or hand off", text: `You get ${span}, so pick before you snap.`, short: `You get ${span}.`, how: "a receiver at once. Otherwise you hand off." };
    }
    case "boot": {
      const way = p.side < 0 ? "left" : "right";
      return { eyebrow: "Bootleg", icon: way, title: `You'll roll out ${way}`, text: "After a fake handoff you roll outside on your own. Throw on the move.", how: "a receiver on the move", short: "You roll outside on your own." };
    }
    case "screen":
      if (p.kind === "bubble") return { eyebrow: "Quick screen", icon: "bolt", title: "Get this screen out fast", text: "One receiver takes a short pass outside. Throw within a second.", how: "him within a second", lead: "One receiver takes a short pass outside." };
      if (p.kind === "end") return { eyebrow: "Screen pass", icon: "shield", title: "Let the screen set up", text: "Your tight end slips out behind the line. Throw as soon as he's out.", how: "your tight end as he slips out", lead: "He waits a moment behind the line." };
      return { eyebrow: "Screen pass", icon: "shield", title: "Let the rush come", text: "Your line lets rushers by on purpose. Throw to your back as he slips out.", how: "your back as he slips out", lead: "Your line lets rushers by on purpose." };
    default:
      return { eyebrow: "Play action", icon: "clock", title: "Be patient on this one", text: "You fake a handoff first. These routes take over two seconds to develop.", how: "a receiver after two seconds", lead: "You fake a handoff first." };
  }
}

// "Click" + "a receiver ...", "Tap" + "a receiver's tag ...", [1-4] + "Throw to a receiver ...".
function throwRow(c, what) {
  if (c.kb) return { input: c.press, text: `Throw to ${what}` };
  if (c.touch) {
    const m = what.match(/^(a receiver|your tight end|your back|him|\S+)(.*)$/);
    const who = m[1] === "him" ? "His tag" : `${cap(m[1])}'s tag`;
    return { input: c.press, text: who + m[2] };
  }
  return { input: c.press, text: cap(what) };
}

// `lesson`: the guide's lesson this card stands in for, or null.
export function copyFor(p, o, lesson = null) {
  const c = how(o);
  const a = about(p);
  const card = { mode: "card", eyebrow: a.eyebrow, icon: a.icon, title: a.title, text: a.text };
  if (p.id === "run") {
    if (p.called) card.aside = "Called runs aren't graded.";
    card.act = snapAct(o);
    return card;
  }
  if (p.id === "rpo") {
    card.rows = [throwRow(c, a.how)];
    if (lesson) {
      card.text = a.short;
      card.act = snapAct(o);
    }
    return card;
  }
  if (!lesson) {
    if (a.aside) card.aside = a.aside;
    return card;
  }
  card.act = snapAct(o);
  card.text = a.lead || a.short;
  card.rows = [throwRow(c, a.how)];
  return card;
}

const isPre = (o) => o.phase === "huddle" || o.phase === "line";

export function create(ctx) {
  const app = (ctx && ctx.app) || {};
  const asked = (ctx && ctx.params && ctx.params.get && ctx.params.get("tips")) || "";
  const forced = asked && asked !== "0" && asked !== "off" ? asked : "";
  const open = (id, t) => (forced ? forced === PACK || forced === id || forced === `${PACK}:${id}` : t.seen(id) < 1);

  let key = 0;
  let quiet = 0;
  let up = null; // the card on screen: { sig, lesson, age, line, huddleOnly, worded }

  // The play to explain: the rule alone for a player who knows screens or
  // RPOs, and in the drill that keeps the ball for him.
  const topic = (t) => {
    const p = specialOf(app.state);
    const o = optionTip(p, app.state);
    if (o) {
      if (app.game && app.game.practice && app.game.practice.keeps) return o;
      if (!open(p.id, t)) return o;
      return forced || !open(o.id, t) ? p : withRule(p, o);
    }
    if (!p || !p.ruled || open(p.id, t)) return p;
    return { ...p, id: RULE_TIP };
  };

  // The last minute, or no huddle.
  const pressed = () => {
    const g = app.game;
    const series = g && g.sitGame && g.sitGame.series;
    return !!g && (!!g.tempo || (!!series && series.clock < 60));
  };

  const wording = (o) => [o.device, o.source === "keys", o.pad, o.stickMode, o.reads, o.phase, o.stage === "call" || o.stage === "recall", o.reading, o.armed, o.huts > 0, o.count, o.clock < 8, o.labels && o.labels.primary].join("|");

  return {
    watch(o, t) {
      if (o.key !== key) {
        key = o.key;
        quiet = 0;
        up = null;
      }
      quiet = o.phase === "line" && !t.core && !o.busy ? quiet + t.dt : 0;
      // The first screen's card carried the rule too.
      if (up && up.ruled && up.age >= 1.5 && !t.known(up.ruled)) t.learn(up.ruled);
      // A throw on a run-pass option: he knows how it works.
      if (o.thrown && o.play && o.play.kind === "rpo" && !t.known("rpo")) t.learn("rpo");
    },
    offer(o, t) {
      if (!isPre(o) || o.busy || o.armed || o.stage === "recall") return null;
      const p = topic(t);
      if (!p || !open(p.id, t)) return null;
      const lesson = lessonFor(p, t.core);
      if (t.core && !lesson) return null;
      const inCall = o.phase === "huddle" && (o.stage === "call" || o.stage === "relay") && !o.cramped;
      if (!lesson) {
        if (t.learning ? quiet < TUNING.quiet : o.phase === "huddle" && !inCall) return null;
      }
      // A Situation's clock holds through the huddle, and a card that only
      // replaces the guide's own costs no time. On a called run the ball
      // goes by itself, so that one may be explained there.
      // An RPO's bubble mostly comes by audible, at the line, so its rule
      // gets a few seconds there unless the game is nearly over.
      let urgent = false;
      const ruled = p.id === "screen" && p.ruled ? RULE_TIP : p.id === "rpo" && p.kind ? OPTION_TIP : "";
      const brief = !!o.urgent && (p.id === OPTION_TIP || ruled === OPTION_TIP) && !lesson && !inCall && o.phase === "line" && !pressed();
      if (o.urgent) {
        if (p.id !== "run" && p.id !== "rpo" && p.id !== OPTION_TIP) return null;
        if (!lesson && !inCall && !brief) return null;
        urgent = true;
      }
      up = { sig: sigOf(p), ruled, lesson, age: 0, line: 0, brief, huddleOnly: urgent && !lesson && !brief, worded: wording(o) };
      return { id: p.id, copy: copyFor(p, o, lesson), rank: RANK[p.id], hold: 60, over: !!lesson, urgent, free: RARE.has(p.id) || !!lesson };
    },
    keep(tip, o, t) {
      if (!up) return null;
      const now = specialOf(app.state);
      const rule = optionTip(now, app.state);
      const p = tip.id === OPTION_TIP ? rule : now && tip.id === RULE_TIP ? { ...now, id: RULE_TIP } : rule && up.ruled === OPTION_TIP ? withRule(now, rule) : now;
      if (sigOf(p) !== up.sig) return null;
      up.age += t.dt;
      if (o.phase === "line") up.line += t.dt;
      if (up.lesson) {
        if (lessonFor(p, t.core) !== up.lesson) return null;
      } else {
        if (up.huddleOnly && o.phase === "line") return null;
        if (up.brief && up.age >= TUNING.brief) return null;
        if (up.age >= TUNING.hold && (o.phase === "huddle" ? up.huddleOnly : up.line >= TUNING.atLine)) return null;
        if (o.armed || o.stage === "recall") return null;
      }
      const w = wording(o);
      if (w === up.worded) return undefined;
      up.worded = w;
      return copyFor(p, o, up.lesson);
    },
  };
}
