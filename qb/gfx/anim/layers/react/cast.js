// Reads how a play ended and deals each man on his feet a part in it.
// Other men are found only among those drawn.
import { MOVES } from "./moves.js";
import { calledBack } from "../../../../js/gameday/screen-picture.js";
import { dice, pick, clamp } from "./kin.js";
import { FREE, fromLens, inForeground, signalCost } from "./foreground.js";

const GAINING = new Set(["complete", "run", "scramble", "sack"]);
const MISSED = new Set(["off target", "overthrown", "uncatchable", "out of bounds"]);
const BEATEN = new Set(["broken up", "contested", "tipped", "batted at the line"]);

export const isBig = (pos) => pos === "OL" || pos === "DL" || pos === "EDGE";

// What kind of ending this was.
//   kind: score | takeaway | first | stop | miss | gain | flag | none
//   won: "O", "D" or ""; heat: 0..1 how much it matters.
export function readOutcome(s) {
  const r = s.result, o = { kind: "none", won: "", heat: 0, yards: 0, why: "", late: false, big: false, sack: false, away: false, drop: false, missed: false, beaten: false };
  if (!r) return o;
  const down = s.down || (s.setup && s.setup.down) || 1, togo = s.togo ?? (s.setup && s.setup.togo) ?? 10;
  const yards = (o.yards = Math.round(GAINING.has(r.kind) ? r.yards || 0 : 0));
  o.why = r.why || ""; o.late = down >= 3;
  const taken = r.kind === "int" || r.turnover || (r.kind === "fumble" && r.turnover !== false);
  if (taken) { o.kind = "takeaway"; o.won = "D"; o.heat = 1; o.big = !!(r.pick6 || r.td); return o; }
  if (r.td && GAINING.has(r.kind)) { o.kind = "score"; o.won = "O"; o.heat = 1; o.big = true; return o; }
  if (r.kind === "incomplete") {
    if (r.spike) return o;
    o.kind = "miss"; o.won = "D";
    o.away = o.why === "thrown away" || !!(s.throwInfo && s.throwInfo.throwaway);
    o.drop = o.why === "dropped"; o.missed = MISSED.has(o.why); o.beaten = BEATEN.has(o.why);
    o.heat = o.away ? 0.15 : clamp(0.5 + (o.late ? 0.3 : 0) + (o.drop || o.beaten ? 0.15 : 0), 0, 1);
    return o;
  }
  if (calledBack(r)) { const was = r.calledBack; o.kind = "flag"; o.won = "D"; o.heat = was.td || was.yards >= togo ? 0.85 : 0.6; return o; }
  if (!GAINING.has(r.kind)) return o;
  if (r.kind !== "sack" && yards >= togo && yards > 0) { o.kind = "first"; o.won = "O"; o.big = yards >= 20; o.heat = clamp(0.6 + (o.late ? 0.2 : 0) + (o.big ? 0.2 : 0), 0, 1); return o; }
  o.sack = r.kind === "sack";
  if (o.sack || o.late || yards <= 0 || (down === 2 && yards <= 1)) {
    o.kind = "stop"; o.won = "D";
    o.heat = o.sack ? 0.95 : clamp(0.45 + (o.late ? 0.35 : 0) + (yards < 0 ? 0.2 : 0), 0, 1);
    return o;
  }
  o.kind = "gain"; o.won = yards >= 6 || yards >= togo * 0.6 ? "O" : ""; o.heat = clamp(yards / 14, 0.15, 0.5);
  return o;
}

// ---- Repertoires.
const L = (...n) => n.map((k) => MOVES[k]);
export const SETS = {
  joy: L("armsUp", "oneUp", "pump", "open", "clapHigh", "wave", "raise", "sky", "flex", "hop", "signal", "wings"),
  joyBig: L("armsUp", "oneUp", "flex", "raise", "pump", "clapHigh", "open", "signal", "wave", "chestBeat"),
  // Seen from behind, what is held in front of the chest is lost.
  joyBack: L("armsUp", "oneUp", "open", "clapHigh", "wave", "raise", "signal", "sky", "wings", "flex", "pump"),
  joyRun: L("oneUp", "armsUp", "wave", "point", "sky", "wings", "pump", "raise"),
  joyMore: L("clap", "clapHigh", "oneUp", "pump", "point", "raise", "wave", "nod"),
  glad: L("pump", "oneUp", "clap", "raise", "point", "clapHigh", "wave"),
  gladBig: L("pump", "oneUp", "clap", "raise", "flex", "clapHigh", "wave"),
  gladBack: L("oneUp", "clapHigh", "raise", "wave", "pump", "flex"),
  mild: L("clap", "nod", "point", "nod", "clap"),
  mildBack: L("nod", "oneUp", "point", "clap"),
  ballJoy: L("showBall", "showBall", "offerBall", "ballWings", "raise", "ballHop"),
  ballMore: L("showBall", "offerBall", "raise", "oneUp"),
  ballGlad: L("firstDown", "showBall", "pump", "offerBall"),
  ballCalm: L("cradle", "nod", "oneHip", "cradle"),
  signal: L("firstDown", "firstDown", "firstDown2"),
  deny: L("noWay", "wag", "swat", "noWay", "flex", "roar", "pump", "chestBeat", "wave"),
  stuff: L("flex", "raise", "pump", "armsUp", "oneUp", "wave", "roar", "chestBeat", "wag"),
  stuffRun: L("oneUp", "pump", "wave", "wag", "raise", "armsUp", "noWay"),
  glumRun: L("slump", "headHand", "chop", "slump", "skyward", "sulk"),
  stuffMore: L("pump", "clap", "oneUp", "point", "nod", "wave"),
  ours: L("ourBall", "armsUp", "oneUp", "wave", "point", "raise", "hop", "open", "pump", "flex"),
  sore: L("headHands", "headHand", "chop", "skyward", "slap", "thighs", "bend", "slump"),
  soreRun: L("headHands", "headHand", "chop", "skyward", "slump", "shrug"),
  dropped: L("headHands", "headHands", "slap", "chop", "skyward", "bend"),
  ask: L("shrug", "plead", "shrug", "thighs", "headHand"),
  robbed: L("plead", "shrug", "headHands", "chop", "skyward"),
  glum: L("slump", "sulk", "skyward", "headHand", "thighs", "slump", "chop"),
  glumBig: L("sulk", "slump", "skyward", "knees", "thighs", "slump", "helmetRest"),
  glumMore: L("sulk", "slump", "hips", "skyward", "helmetRest"),
  ease: L("loose", "hips", "oneHip", "crossed", "clasp", "collar", "mask", "stretch", "bounce", "loose", "helmetRest", "hips"),
  easeBig: L("hips", "oneHip", "loose", "knees", "collar", "crossed", "stretch", "clasp", "mask", "hips", "loose"),
  easeUp: L("loose", "hips", "oneHip", "crossed", "clasp", "collar", "mask", "stretch", "hips", "loose"),
  joyEnd: L("clap", "clap", "hips", "oneHip", "crossed", "loose", "bounce"),
  arrive: L("armsUp", "oneUp", "pump", "clapHigh", "raise", "wave", "clap"),
  walk: L("walk", "walk", "walk", "walkHips", "walk", "walk"),
  walkLow: L("trudge", "trudge", "trudge", "walkHips"),
  walkGlad: L("walk", "clap", "walkHips", "walk", "walk"),
  qbJoy: L("armsUp", "oneUp", "pump", "signal", "point", "raise"),
  front: L("huddleLow", "huddleLean", "huddleOne", "huddleClasp", "huddleMid"),
  frontLow: L("huddleLow", "huddleLean", "huddleOne", "huddleClasp"),
  rear: L("huddleTall", "huddleFold", "huddleCollar", "huddleLoose"),
  rearBig: L("huddleMid", "huddleTall", "huddleCollar", "huddleLoose", "huddleFold"),
  wait: L("hips", "loose", "crossed", "bounce", "oneHip", "collar", "stretch", "clasp", "mask", "loose"),
  waitBig: L("hips", "knees", "oneHip", "collar", "loose", "crossed", "stretch", "hips"),
  idle: L("watch", "watchHips", "watchOne", "watchLow", "watch", "collar"),
  trail: L("follow", "watchHips", "follow", "watchOne"),
  urge: L("urge", "cheerOn", "pointOut", "urge", "pump"),
  urgeOn: L("urge", "cheerOn", "pointOut", "oneUp", "wave", "raise"),
};

// Whether a move can be done with the ball tucked under the right arm.
const ONE_HAND = new Set(["firstDown", "pump", "point", "nod", "oneHip", "loose", "walk", "walkHips", "trudge", "slump", "sulk", "headHand", "chop", "wave", "wag", "watch"]);
export const BALL_MOVES = new Set(["showBall", "offerBall", "ballWings", "ballHop", "cradle", "oneUp", "raise"]);
export const fitsBall = (mv) => BALL_MOVES.has(mv.name) || ONE_HAND.has(mv.name);

export function seedOf(s) {
  const a = (s.setup && s.setup.seed) || 0, r = s.result || {};
  return (Math.imul(a | 0, 31) ^ Math.imul(Math.round((r.t ?? s.t ?? 0) * 60), 7919) ^ Math.imul(Math.round((s.los || 0) * 10), 104729)) | 0;
}
export function idSeed(id) { let h = 7; const t = String(id); for (let i = 0; i < t.length; i++) h = (h * 31 + t.charCodeAt(i)) >>> 0; return (h % 9973) + 1; }

const dist = (a, x, y) => Math.hypot(a.x - x, a.y - y);

// Picks from `set` the move least like what men near him are doing.
// others: [{ x, y, side, move }].
const ANY = {};
export function choose(set, u, me, others, opt = ANY) {
  const moving = !!opt.moving, ball = !!opt.ball, not = opt.not || null, still = !!opt.still;
  const n = set.length, at = Math.floor(u * n);
  let best = null, low = Infinity;
  for (let i = 0; i < n; i++) {
    const mv = set[(at + i) % n];
    if (mv === not) continue;
    if (ball && !fitsBall(mv)) continue;
    if (moving && mv.run < 0.5) continue;
    if (still && mv.look === "low") continue;
    let cost = i * 0.35;
    if (moving && mv.easy) cost += 1.5;
    for (let j = 0; j < others.length; j++) {
      const o = others[j];
      if (o === me || !o.move || o.side !== me.side) continue;
      const d = dist(o, me.x, me.y);
      const near = d < 3.5 ? 1 : d < 8 ? 0.5 : 0.12;
      if (o.move === mv) cost += (mv.look === "calm" ? 1.6 : 4) * near + 0.15;
      else if (o.move.look === mv.look && mv.look !== "calm") cost += 2.2 * near;
      if (mv.look === "wide" && d < 2.2) cost += 0.8;
    }
    if (cost < low) { low = cost; best = mv; }
  }
  return best || (ball ? MOVES.cradle : moving ? MOVES.walk : MOVES.loose);
}

function nearest(list, side, x, y, ok) {
  let best = null, bd = Infinity;
  for (const c of list) {
    if (c.side !== side || (ok && !ok(c))) continue;
    const d = dist(c, x, y);
    if (d < bd) { bd = d; best = c; }
  }
  return best;
}

function part(F, it, seed, holder) {
  const s = F.play, p = it.p, fallers = F.ctx.fallers;
  return {
    id: p.id, side: p.side, pos: p.pos, x: it.x, y: it.y, qb: p === s.qb || !!(s.qb && p.id === s.qb.id), big: isBig(p.pos),
    eyes: !!it.headless, fell: it.pose.kind === "down" || !!F.down(p.id) || !!(fallers && fallers.has(p.id)),
    ball: p.id === holder, speed: Math.hypot(it.v ? it.v[0] : p.vx || 0, it.v ? it.v[1] : p.vy || 0),
    seed: (seed ^ Math.imul(idSeed(p.id), 2654435761)) | 0, rank: 9, set: null,
    role: "by", mood: "calm", delay: 0.2, move: null, more: null, turns: 0, face: "spot", aim: Math.PI / 2, aimUp: 0.1, look: "spot", far: 0,
  };
}

// A part for a man who comes into view after the whistle.
export function joinScene(sc, F, it) {
  const c = part(F, it, sc.seed, null), o = sc.o;
  c.far = dist(c, sc.x, sc.y); c.aim = Math.atan2(sc.y - c.y, sc.x - c.x); c.delay = 0.2 + 0.3 * dice(c.seed, 2);
  if (!c.fell && (o.kind === "score" || o.kind === "takeaway")) {
    if (o.won === c.side) { c.role = "mate"; c.mood = "joy"; c.turns = 2; c.more = SETS.joyMore; c.set = SETS.joyRun; }
    else { c.mood = "glum"; c.face = "away"; c.look = "none"; c.set = SETS.glum; }
    c.move = choose(c.set, dice(c.seed, 1), c, sc.all);
  }
  sc.by.set(c.id, c); sc.all.push(c);
  return c;
}

// Builds the scene after the whistle. items: driver items.
// Each part: { id, side, x, y, role, mood, delay, move, more, turns, face, aim, aimUp, look }.
//   mood: joy | glad | mild | sore | glum | calm
//   face: "spot" | "away" | "aim" | "crowd" | "keep"
//   look: "spot" | "qb" | "aim" | "none"
export function castScene(F) {
  const s = F.play, r = s.result, o = readOutcome(s), seed = seedOf(s), items = F.items;
  const by = new Map(), all = [];
  const fallers = F.ctx.fallers;
  const holder = F.holder && s.ball && (s.ball.state === "held" || s.ball.state === "carried") ? F.holder.id : null;
  for (const it of items) { const c = part(F, it, seed, holder); by.set(c.id, c); all.push(c); }
  const ti = s.throwInfo, b = s.ball || {};
  const find = (id) => (id && by.get(id)) || null;
  const qb = s.qb ? find(s.qb.id) : null;
  const carrier = find(s.carrier) || find(r.catcher) || (r.kind === "sack" || r.kind === "scramble" ? qb : null);
  const held = find(holder);

  // Where it ended.
  let x = Number.isFinite(b.x) ? b.x : s.ballX || 26, y = Number.isFinite(b.y) ? b.y : s.los || 50;
  let hero = null, goat = null, foe = find(r.by);
  if (o.kind === "miss") {
    const t = s.incompleteTail || b.target || (ti && ti.aim);
    if (t && Number.isFinite(t.x)) { x = t.x; y = t.y; }
    const rec = s.catchInfo && s.catchInfo.rec ? find(s.catchInfo.rec.id) : null;
    goat = o.away ? null : rec || find(ti && ti.targetId) || nearest(all, "O", x, y, (c) => !c.qb && !c.big);
    if (!foe || dist(foe, x, y) > 8) foe = nearest(all, "D", x, y, (c) => dist(c, x, y) < 6);
    hero = o.away ? null : foe;
  } else {
    const man = o.kind === "takeaway" ? held || carrier || foe : carrier || held;
    if (man) { x = man.x; y = man.y; }
    if (o.kind === "takeaway") { hero = man; goat = find(ti && ti.targetId) || nearest(all, "O", x, y, (c) => !c.qb); }
    else if (o.kind === "flag") { goat = foe || man; hero = find(r.penalty && r.penalty.on) || nearest(all, "D", x, y); }
    else if (o.won === "D") { hero = foe || nearest(all, "D", x, y); goat = man; }
    else { hero = man; goat = foe || nearest(all, "D", x, y); }
  }
  for (const c of all) c.far = dist(c, x, y);

  const up = all.filter((c) => !c.fell && !c.eyes);
  // Rank on each side by nearness to the spot.
  for (const side of ["O", "D"]) {
    const mine = up.filter((c) => c.side === side).sort((a, b2) => a.far - b2.far);
    mine.forEach((c, i) => { c.rank = i; });
  }
  // The next defender in reaches over the pile for a while (contact's
  // "second"), so the man after him leads the celebration.
  let lead0 = 0;
  if (o.kind === "stop" && fallers && fallers.size > 1) {
    const first = up.find((c) => c.side === "D" && c.rank === 0);
    if (first && first.far < 3 && up.some((c) => c.side === "D" && c.rank === 1 && c.far < 14)) lead0 = 1;
  }
  // Those nearest choose first.
  up.sort((a, b2) => (b2 === hero) - (a === hero) || (b2 === goat) - (a === goat) || a.far - b2.far);

  // Seen from behind by the quarterback's eye.
  const eye = F.eye;
  // Who gives the first-down signal: the carrier if he stands, else the
  // nearest teammates, and one man back in the line.
  const signers = new Set();
  if (o.kind === "first" && eye) {
    // From the helmet only men whose bodies are in the picture signal.
    const mine = up.filter((c) => c.side === "O" && !c.qb), cost = new Map();
    for (const c of mine) {
      let v = signalCost(F, c.x, c.y, x, y);
      if (v === Infinity) continue;
      const dx = c.x - eye[0], dy = c.y - eye[1], d = Math.hypot(dx, dy) || 1;
      for (const q of all) {
        if (q === c || q.eyes || q.fell) continue;
        const along = ((q.x - eye[0]) * dx + (q.y - eye[1]) * dy) / d, off = Math.abs((q.x - eye[0]) * dy - (q.y - eye[1]) * dx) / d;
        if (along > 0 && along < d && off < 1) v += 20 * (1 - off);
      }
      cost.set(c, v);
    }
    let n = o.heat > 0.75 ? 2 : 1;
    for (const c of mine) if (n > 0 && cost.has(c) && (c.far < 25 || signers.size === 0)) { signers.add(c); n--; }
    let back = null, best = Infinity;
    for (const [c, v] of cost) if (c.big && !signers.has(c) && c.far > 6 && v < best) { best = v; back = c; }
    if (!back && !signers.size) for (const [c, v] of cost) if (v < best) { best = v; back = c; }
    // Nobody framed yet: the camera is still coming round to the spot.
    if (!back && !signers.size) back = mine.find((c) => fromLens(F, c.x, c.y) >= FREE) || null;
    if (back) signers.add(back);
  } else if (o.kind === "first") {
    const mine = up.filter((c) => c.side === "O");
    let n = o.heat > 0.75 ? 2 : 1;
    for (const c of mine) if (n > 0 && !c.qb && (c.far < 25 || signers.size === 0)) { signers.add(c); n--; }
    let back = null, best = Infinity;
    for (const c of mine) {
      if (!c.big || signers.has(c) || c.far <= 6) continue;
      const cost = c.far;
      if (cost < best) { best = cost; back = c; }
    }
    if (back && dice(seed, 91) < 0.8) signers.add(back);
    if (qb && !qb.eyes && !qb.fell && dice(seed, 92) < 0.5) signers.add(qb);
  }

  for (const c of up) {
    const u = (k) => dice(c.seed, k);
    const won = o.won === c.side, lost = o.won && !won;
    const moving = c.speed > 4.5;
    const back = !!eye && Math.hypot(c.x - eye[0], c.y - eye[1]) < 30 && c.side === "O";
    const opt = { moving, ball: c.ball, still: c.qb };
    const take = (set, k = 1) => { c.set = set; c.move = choose(set, u(k), c, up, opt); };
    const lead = c === hero || c === goat;
    c.delay = lead ? 0.02 + 0.06 * u(2) : 0.05 + 0.25 * u(2) + Math.min(0.08, c.far * 0.003);
    c.aim = Math.atan2(y - c.y, x - c.x); c.aimUp = 0.05;
    const close = c.far < 12;
    // Share of bystanders who join in.
    const joins = (base) => u(3) < base + (close ? 0.2 : 0) - (c.big ? 0.1 : 0) - (c.far > 30 ? 0.2 : 0);
    const joy = c.qb ? SETS.qbJoy : c.big ? SETS.joyBig : back ? SETS.joyBack : SETS.joy;
    const glad = back ? SETS.gladBack : c.big ? SETS.gladBig : SETS.glad;
    const mild = back ? SETS.mildBack : SETS.mild;
    const glum = c.big ? SETS.glumBig : SETS.glum;

    if (o.kind === "score" || o.kind === "takeaway") {
      if (won) {
        c.mood = "joy"; c.turns = 3; c.more = c.ball ? SETS.ballMore : SETS.joyMore;
        if (c === hero) { c.role = "hero"; c.face = "crowd"; c.look = "none"; c.aim = c.side === "O" ? -Math.PI / 2 : Math.PI / 2; c.aimUp = 0.15; take(c.ball ? SETS.ballJoy : joy); }
        else if (u(3) < 0.1 && !close && !c.qb) { c.mood = "mild"; c.turns = 1; c.more = null; take(mild); }
        else {
          c.role = "mate";
          if (o.kind === "takeaway") { take(c.rank < 3 && u(4) < 0.6 ? [MOVES.ourBall] : SETS.ours); }
          else take(c.far < 22 && c.far > 4 ? SETS.joyRun : joy);
          if (c.move === MOVES.ourBall) { c.aim = -Math.PI / 2; c.face = "aim"; c.look = "aim"; }
        }
      } else {
        c.face = "away"; c.look = "none";
        if (c === goat || (c.qb && o.kind === "takeaway") || c.rank < 1) { c.role = "goat"; c.mood = "sore"; c.turns = 1; c.more = SETS.glumMore; take(moving ? SETS.soreRun : SETS.sore); }
        else if (joins(0.55)) { c.mood = "glum"; take(close && u(4) < 0.5 ? SETS.soreRun : moving ? SETS.glumRun : glum); }
      }
    } else if (o.kind === "first") {
      if (won) {
        c.mood = "glad"; c.turns = o.big ? 1 : 0; c.more = c.ball ? SETS.ballMore : SETS.joyMore;
        if (signers.has(c)) {
          c.role = "signal"; c.set = SETS.signal; c.move = c.ball || moving || (back && c.big) ? MOVES.firstDown : pick(SETS.signal, u(1));
          c.aim = Math.PI / 2; c.aimUp = 0.12; c.face = "aim"; c.look = "aim"; c.delay = 0.03 + 0.12 * u(2);
          if (c === hero) c.turns = Math.max(c.turns, 1);
        } else if (c.qb || joins(0.35 + 0.4 * o.heat)) take(u(4) < o.heat ? glad : mild);
        else { c.mood = "calm"; c.turns = 0; }
      } else {
        c.face = "away"; c.look = "none";
        if (c.rank === 0 && (o.heat > 0.7 || u(5) < 0.6)) { c.role = "goat"; c.mood = "sore"; c.turns = 1; c.more = SETS.glumMore; take(moving ? SETS.soreRun : SETS.sore); }
        else if (joins(0.15 + 0.35 * o.heat)) { c.mood = "glum"; take(moving ? SETS.glumRun : glum); }
      }
    } else if (o.kind === "stop") {
      if (won) {
        if (c.rank === lead0 || (c.rank === lead0 + 1 && o.heat > 0.7)) { c.role = "hero"; c.mood = "joy"; c.turns = 1; c.more = SETS.stuffMore; c.face = c.far < 5 ? "spot" : "crowd"; c.delay = 0.05 + 0.1 * u(2); take(SETS.stuff); }
        else if (joins(0.1 + 0.55 * o.heat)) { c.mood = "glad"; take(u(4) < o.heat * 0.8 ? (moving ? SETS.stuffRun : SETS.stuff) : mild); }
      } else {
        c.face = "keep"; c.look = "none";
        if (c.qb || (c.rank === 0 && o.heat > 0.6)) { c.role = "goat"; c.mood = "sore"; take(c.qb ? [MOVES.headHands, MOVES.chop, MOVES.skyward, MOVES.shrug, MOVES.headHand] : moving ? SETS.soreRun : SETS.sore); }
        else if (joins(0.05 + 0.45 * o.heat)) { c.mood = "glum"; take(moving ? SETS.glumRun : glum); }
      }
    } else if (o.kind === "miss") {
      if (won) {
        if (c === hero && (o.beaten || o.late || u(5) < 0.5)) { c.role = "hero"; c.mood = "joy"; c.turns = 1; c.more = SETS.stuffMore; c.face = "crowd"; c.delay = 0.08 + 0.08 * u(2); take(o.beaten ? SETS.deny : [MOVES.noWay, MOVES.wag, MOVES.pump, MOVES.wave]); }
        else if (!o.away && joins(0.05 + 0.5 * o.heat)) { c.mood = "glad"; take(u(4) < 0.6 ? [MOVES.noWay, MOVES.pump, MOVES.oneUp, MOVES.wave, MOVES.point, MOVES.raise] : mild); }
        else if (o.away && c.rank === 0 && u(5) < 0.4) { c.mood = "mild"; take([MOVES.noWay, MOVES.nod]); }
      } else {
        if (c === goat) {
          c.role = "goat"; c.mood = "sore"; c.turns = 1; c.more = SETS.glumMore; c.delay = 0.06 + 0.08 * u(2);
          take(o.drop ? SETS.dropped : o.missed ? SETS.ask : SETS.robbed);
          if (c.move === MOVES.shrug || c.move === MOVES.plead) { c.face = "qb"; c.look = "qb"; } else { c.face = "keep"; c.look = "none"; }
        } else if (c.qb) {
          c.role = "goat"; c.mood = o.away ? "calm" : "sore"; c.face = "keep"; c.look = "spot";
          if (!o.away) take(o.drop ? [MOVES.shrug, MOVES.headHands, MOVES.skyward, MOVES.plead] : o.missed ? [MOVES.chop, MOVES.slap, MOVES.headHands, MOVES.skyward, MOVES.thighs] : [MOVES.headHand, MOVES.chop, MOVES.skyward, MOVES.shrug]);
        } else if (!o.away && joins(0.0 + 0.45 * o.heat)) { c.mood = "glum"; c.face = "keep"; c.look = "none"; take(moving ? SETS.glumRun : glum); }
      }
    } else if (o.kind === "flag") {
      // A play called back: the offense pleads, the defense waves it off.
      if (won) {
        if (c === hero) { c.role = "hero"; c.mood = "glad"; take([MOVES.noWay, MOVES.wag, MOVES.pump]); }
        else if (joins(0.1 + 0.3 * o.heat)) { c.mood = "mild"; take(u(4) < 0.5 ? [MOVES.noWay, MOVES.wave, MOVES.clap] : mild); }
      } else {
        c.face = "keep"; c.look = "none";
        if (c === goat || c === carrier || c.qb) { c.role = "goat"; c.mood = "sore"; c.turns = 1; c.more = SETS.glumMore; take(moving ? SETS.soreRun : SETS.robbed); }
        else if (joins(0.15 + 0.4 * o.heat)) { c.mood = "glum"; take(moving ? SETS.glumRun : u(4) < 0.5 ? SETS.ask : glum); }
      }
    } else if (o.kind === "gain") {
      if (won) {
        if (c === hero) { c.role = "hero"; c.mood = "mild"; take(c.ball ? [MOVES.oneUp, MOVES.pump, MOVES.nod] : mild); }
        else if (joins(0.1 + 0.5 * o.heat)) { c.mood = "mild"; take(mild); }
      } else if (lost && c.rank === 0 && o.yards >= 7 && u(5) < 0.5) { c.mood = "glum"; c.face = "keep"; c.look = "none"; take(glum); }
    }
    if (eye && c.side === "O" && o.kind !== "score" && (c.mood === "glad" || c.mood === "mild") && inForeground(F, c.x, c.y)) c.move = null;
    if (!c.move) { c.mood = "calm"; c.turns = 0; c.more = null; c.face = "spot"; c.look = "spot"; c.delay = 0.08 + 0.25 * u(2); }
  }
  return { o, seed, x, y, hero: hero ? hero.id : null, qb: qb ? qb.id : null, by, all, follow: o.kind !== "miss" && !!hero };
}

// What he settles into once his reaction is spent.
export function restSet(c, moving) {
  const low = c.mood === "sore" || c.mood === "glum";
  if (c.ball) return SETS.ballCalm;
  if (moving) return low ? SETS.walkLow : c.mood === "joy" ? SETS.walkGlad : SETS.walk;
  return low ? SETS.glumMore : c.big ? SETS.easeBig : SETS.ease;
}
