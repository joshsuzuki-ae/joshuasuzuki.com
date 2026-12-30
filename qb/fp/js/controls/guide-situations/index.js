// Tips for managing a Situation: stopping a running clock, saving time,
// kicking, kneeling out a lead, and the try after a touchdown. Each is
// shown once, on the result screen, where the game clock waits and every
// control the card names works at that moment. They say what a control
// does and leave the choice to the player.
// (See ../guide-tips.js and ../guide-kit.js.)
import { clockRegime, needsClockStop, outOfBoundsStops, FG_RANGE_LOS, TEMPO_CLOCK, SPIKE_SET_TIME } from "../../../../js/sim/series.js";
import { how, keys, button } from "../guide-kit.js";
import { TOOLS, readTools } from "./buttons.js";

const PACK = "situations";
export const TUNING = Object.freeze({
  settle: 0.7, // seconds the result has to itself
  hold: 9,
  seen: 1.5, // as the tips count a showing
  every: 0.25, // seconds between readings of what is on offer
  patience: 2, // seconds to wait for the tools to be drawn
  gap: 1, // result screens left quiet after one of these tips
  kickMax: 59, // longest field goal worth pointing out
  kickSoon: 40, // game clock inside which a field goal is timely on any down
  room: 20, // game clock needed for advice about the next play
  field: 85, // yard line past which sideline advice no longer helps
  chase: 600, // game clock inside which hurrying a comeback is worth a word
  deep: 17, // ...or any time in the fourth quarter this far behind
});

export const icons = {
  posts: "M7 3v8h10V3M12 11v10M9 21h6",
  sideline: "M15 3v18M4 12h8M9 8.5l3.5 3.5L9 15.5M19 6v.01M19 12v.01M19 18v.01",
};

// In the order they are tried. `free`: moments that may not come again soon.
const ORDER = ["try", "kneel", "clock", "kick", "pace"];
const RANK = { try: 9, kneel: 8, clock: 7, kick: 6, pace: 6 };
const FREE = new Set(["try", "kneel", "clock", "kick"]);
const ANYTIME = new Set(["try", "kneel"]);

// `pace` has two halves, one for each stretch of a comeback. Each is
// remembered by itself, so meeting one doesn't use up the other.
const HALVES = { pace: ["tempo", "sideline"] };
const memo = (id, form) => (HALVES[id] ? `${id}-${form}` : id);

const SAVED = TEMPO_CLOCK.normal.runoff - SPIKE_SET_TIME;
const blocked = (r) => !!(r && (r.hitsTwoMin || r.expires || r.hitsQuarter));
const lastPlay = (series) => (series.plays && series.plays[series.plays.length - 1]) || null;

// What tip `id` would teach with these actions on offer, or null.
// `info` is the controller's availableActions().
export function momentFor(id, info) {
  if (!info || !info.series || info.recap || info.specialResult || info.pendingTwoPt) return null;
  const s = info.series;
  if (id === "try") return info.pendingTry ? { id, form: "try", tools: ["pat", "two"] } : null;
  if (s.over || s.pendingTry || info.pendingTry) return null;
  const goal = (info.situation && info.situation.goal) || null;
  const { mode, need } = clockRegime(s, goal);
  const behind = s.them - s.us;
  const next = info.nextRunoff;
  const running = !!s.running && !!next;

  if (id === "kneel") {
    if (mode !== "run-out" || !info.kneelOffered || !info.canKneelOut) return null;
    // Just above 2:00 the press only runs the clock to the warning.
    if (s.running && !s.twoMinute && s.clock > 120 && s.clock - Math.max(0, s.playClock - 2) <= 120) return null;
    return { id, form: "kneel", tools: ["kneel"] };
  }

  if (id === "clock") {
    if (mode !== "hurry" || !running || next.hitsTwoMin || next.hitsQuarter) return null;
    const tools = [];
    if (info.timeout) tools.push("timeout");
    if (info.spike && s.down < 4 && !blocked(info.spikeRunoff)) tools.push("spike");
    return tools.length ? { id, form: tools.join("+"), tools } : null;
  }

  if (id === "kick") {
    if (blocked(info.kickRunoff)) return null;
    const fourth = s.down === 4;
    const inRange = !!(info.fg && info.fgInfo && info.fgInfo.dist <= TUNING.kickMax);
    if (mode === "hurry") {
      // Chasing a touchdown late, a kick all but ends the game.
      if (need !== "fg" || !inRange) return null;
      if (!fourth && (s.los < FG_RANGE_LOS || s.clock > TUNING.kickSoon)) return null;
      return { id, form: fourth ? "fourth" : "range", tools: ["fg"] };
    }
    if (!fourth) return null;
    const tools = [];
    if (inRange) tools.push("fg");
    if (info.punt) tools.push("punt");
    return tools.length ? { id, form: "fourth", tools } : null;
  }

  if (id === "pace") {
    if (s.down >= 4 || blocked(next)) return null;
    if (needsClockStop(s, goal)) {
      if (s.clock - (next ? next.seconds : 0) < TUNING.room || s.los >= TUNING.field) return null;
      const p = lastPlay(s);
      const missed = !!p && !s.running && !p.spike && !p.clockEvent && p.result && p.result.kind === "incomplete";
      return { id, form: "sideline", tools: [], missed };
    }
    if (mode === "normal" && s.quarter === 4 && behind > 0 && running && !info.tempo && (s.clock <= TUNING.chase || behind >= TUNING.deep)) return { id, form: "tempo", tools: ["tempo"] };
    return null;
  }
  return null;
}

// One row for each tool. With several, each needs a name beside its input.
function rowsFor(c, list, tool) {
  const many = list.length > 1;
  return list.map(({ id, head, short, text, brief, alone }) => {
    const b = tool(id);
    if (!many) return { input: c.either(b.key, b.label), text: alone || text };
    if (c.touch) return { input: button(b.label), head: short, text: brief };
    return { input: keys(b.key), head: head || b.label, text };
  });
}

const fallback = (id) => ({ key: TOOLS[id].key, label: TOOLS[id].label, point: { text: TOOLS[id].label } });

// The card for a moment. `found` maps tools to what is on screen.
export function cardFor(m, o, found = null) {
  const c = how(o);
  const tool = (id) => (found && found[id]) || fallback(id);
  const card = (eyebrow, icon, title, more) => ({ mode: "card", eyebrow, icon, title, ...more, ...(m.tools.length === 1 ? { point: tool(m.tools[0]).point } : null) });
  const rows = (all) => rowsFor(c, m.tools.map((id) => ({ id, ...all[id] })), tool);

  if (m.id === "clock") {
    return card("Game clock", "clock", "The clock is still running", {
      rows: rows({
        timeout: { short: "Keep down", text: "Stops it and keeps your down", brief: "Stops the clock", alone: "Stops the clock and keeps your down." },
        spike: { short: "Use a down", text: "Stops it but uses a down", brief: "Stops the clock", alone: "Stops the clock, but uses a down." },
      }),
    });
  }
  if (m.form === "tempo") {
    return card("Tempo", "bolt", "Hurry-up saves time", {
      rows: rows({ tempo: { text: `Skip the huddle to save about ${SAVED} seconds between plays.` } }),
    });
  }
  if (m.form === "sideline") {
    return card("Game clock", "sideline", m.missed ? "Incompletions stop the clock" : "Sideline catches stop the clock", {
      text: m.missed
        ? "So does going out of bounds. Receivers who catch near the sideline step out on their own."
        : "Receivers who catch near the sideline step out on their own. Incomplete passes stop it too.",
      point: { sel: "[data-sit-clock]" },
    });
  }
  if (m.id === "kick") {
    const both = m.tools.length > 1;
    const title = m.form === "range" ? "A field goal is in range" : both ? "Kick, or go for it" : m.tools[0] === "fg" ? "Kick, or go for it" : "Punt, or go for it";
    return card(m.form === "range" ? "Kicking" : "Fourth down", "posts", title, {
      rows: rows({
        fg: { head: "Field goal", short: "3 points", text: "3 points if good", brief: "If the kick is good", alone: m.form === "range" ? "You can kick for 3 points on any down. The kick ends your drive." : "Kick for 3 points. The kick ends your drive." },
        punt: { short: "Give up ball", text: "They start farther back", brief: "They start farther back", alone: "Give them the ball much farther from your end zone." },
      }),
    });
  }
  if (m.id === "kneel") {
    return card("Protecting a lead", "shield", "Kneeling burns clock", {
      rows: rows({ kneel: { text: "Drains time safely. Each kneel costs a down and a yard." } }),
    });
  }
  return card("After the touchdown", "flag", "Choose how to add points", {
    rows: rows({
      pat: { head: "Kick", short: "1 point", text: "1 point, usually good", brief: "Usually good" },
      two: { head: "Go for 2", short: "2 points", text: "2 points, one snap from the 2", brief: "One snap from the 2" },
    }),
  });
}

const DONE_WORDS = { timeout: "Timeout called", tempo: "Hurry-up is on" };

export function create(ctx) {
  const app = (ctx && ctx.app) || {};
  const asked = (ctx && ctx.params && ctx.params.get && ctx.params.get("tips")) || "";
  const forced = asked && asked !== "0" && asked !== "off" ? asked : "";
  const actions = () => (ctx && ctx.sitActions ? ctx.sitActions() : null);
  const read = (ids) => readTools(ctx && ctx.stage, ids);

  const times = (id) => (HALVES[id] ? HALVES[id].length : 1);
  const open = (id, form, t) => {
    if (forced) return forced === PACK || forced === id || forced === `${PACK}:${id}`;
    if (t.seen(id) >= times(id)) return false;
    return !HALVES[id] || !t.known(memo(id, form));
  };
  const anyOpen = (id, t) => (HALVES[id] || [id]).some((f) => open(id, f, t));
  const learn = (id, form, t) => {
    const k = memo(id, form);
    if (!t.known(k)) t.learn(k);
  };

  let key = 0;
  let post = 0;
  let unasked = 0; // time on this result screen that another tip held
  let taken = false; // this result screen has had its tip
  let lastKey = -9; // the snap this pack last spoke on
  let info = null;
  let age = 0;
  let stamp = "";
  let up = null;
  let game = null;
  let tempo = null;
  let regime = null;
  let drives = 0;

  const seriesNow = () => (app.game && app.game.sitGame && app.game.sitGame.series) || null;
  const stampOf = (s) => `${s.plays.length}|${s.timeouts}|${s.running}|${!!s.pendingTry}|${!!s.over}|${app.game.tempo}|${app.game.pendingTwoPt}`;
  function now() {
    const s = seriesNow();
    if (!s) return null;
    const st = stampOf(s);
    if (!info || st !== stamp || age >= TUNING.every) {
      info = actions();
      stamp = stampOf(s);
      age = 0;
    }
    return info;
  }

  function kicked(over, t) {
    if (over && (over.kind === "fg" || over.kind === "fgMiss" || over.kind === "punt")) learn("kick", "kick", t);
    if (over && (over.tryKind === "pat" || over.tryKind === "two")) learn("try", "try", t);
  }

  // Whatever the player has already done needs no tip.
  function notice(g, t) {
    if (g !== game) {
      game = g;
      tempo = g.tempo;
      regime = g.tempoRegime;
      drives = g.sitGame.drives ? g.sitGame.drives.length : 0;
    }
    if (g.tempo !== tempo && g.tempoRegime === regime) learn("pace", "tempo", t);
    tempo = g.tempo;
    regime = g.tempoRegime;
    const list = g.sitGame.drives || [];
    for (; drives < list.length; drives++) if (list[drives].side === "us") kicked(list[drives].over, t);
    if (g.pendingTwoPt) learn("try", "try", t);
    const snapKind = app.sitSnap && app.sitSnap.kind;
    if (snapKind === "spike") learn("clock", "clock", t);
    if (snapKind === "kneel") learn("kneel", "kneel", t);
    const s = g.sitGame.series;
    if (!s) return;
    if (s.over) kicked(s.over, t);
    if (s.deadBallTimeout && s.deadBallTimeout.off) learn("clock", "clock", t);
    const p = lastPlay(s);
    if (!p) return;
    if (p.spike) learn("clock", "clock", t);
    else if (p.kneel) learn("kneel", "kneel", t);
    else if (p.oob && !p.td && !p.clockEvent && outOfBoundsStops(s) && clockRegime(s, g.situation && g.situation.goal).mode === "hurry") learn("pace", "sideline", t);
  }

  const wording = (o) => `${o.device}|${!!o.pad}`;

  return {
    watch(o, t) {
      if (!o.situation) return;
      const g = app.game;
      if (!g || !g.sitGame) return;
      if (o.key !== key) {
        key = o.key;
        post = unasked = 0;
        taken = false;
        info = up = null;
      }
      notice(g, t);
      if (o.phase !== "post") return;
      age += t.dt;
      if (t.core || o.breakdown || o.barUp === false) post = 0;
      else post += t.dt;
      // Nobody is asked for a tip while another one is up.
      if (!taken) {
        unasked += t.dt;
        if (unasked > 0.5) taken = true;
      }
    },
    offer(o, t) {
      unasked = 0;
      if (!o.situation || o.phase !== "post" || taken || t.core || o.busy || o.over || o.breakdown) return null;
      if (post < TUNING.settle || o.result === "delay") return null;
      let a = null;
      for (const id of ORDER) {
        if (!forced && !ANYTIME.has(id) && o.key - lastKey <= TUNING.gap) continue;
        if (!anyOpen(id, t)) continue;
        a = a || now();
        if (!a) return null;
        const m = momentFor(id, a);
        if (!m || !open(id, m.form, t)) continue;
        const found = m.tools.length ? read(m.tools) : null;
        // Name only controls that are on screen.
        if (found && m.tools.some((x) => !found[x])) {
          if (post < TUNING.settle + TUNING.patience) return null;
          continue;
        }
        up = { m, found, worded: wording(o), before: t.seen(id), age: 0, done: false, shown: false };
        return { id, copy: cardFor(m, o, found), rank: RANK[id], hold: TUNING.hold, times: times(id), free: FREE.has(id) };
      }
      return null;
    },
    keep(tip, o, t) {
      if (!up || up.m.id !== tip.id) return null;
      if (up.done) return undefined;
      taken = true;
      up.age += t.dt;
      if (!up.shown && (forced ? up.age >= TUNING.seen : t.seen(tip.id) > up.before)) {
        up.shown = true;
        lastKey = o.key;
        if (HALVES[tip.id]) learn(tip.id, up.m.form, t);
      }
      if (o.breakdown) return null;
      const a = now();
      const s = a && a.series;
      if (!s) return null;
      const used = up.m.tools.includes("timeout") && s.deadBallTimeout && s.deadBallTimeout.off ? "timeout" : up.m.form === "tempo" && a.tempo ? "tempo" : "";
      if (used) {
        up.done = true;
        lastKey = o.key;
        return { mode: "ok", title: DONE_WORDS[used] };
      }
      const m = momentFor(tip.id, a);
      if (!m || m.form !== up.m.form || m.tools.join() !== up.m.tools.join()) return null;
      const w = wording(o);
      if (w === up.worded) return undefined;
      up.worded = w;
      return cardFor(up.m, o, up.found);
    },
  };
}
