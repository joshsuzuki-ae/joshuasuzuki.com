// What a play sounds like, read off the simulation each frame. It only
// reads. Every cue is kept with its moment on the tape, so the replay plays
// the same sounds again. No Web Audio here.
//
// out: {
//   play(cue, delay, scale, again) -> the take used, or null
//   react(kind, facts)
//   lift(v), drop(), cut(), cutReplay()
//   home()                  whether the offense is at home
//   ear                     { x, y, inside }
//   step()                  the footstep for today's turf
//   next()                  (optional) whether the new renderer is drawing
//   game()                  (optional) what main.js lends
//   ready(kind)             (optional) gets a reaction ready ahead
// }
import { TOUCHED, afterTape, bounces, missBounces, stripBounces } from "./bounces.js";
import { asPlayed } from "../../../js/gameday/screen-picture.js";
import { fallsEarly } from "../interface/contact-flow.js";
import { FLAG_ANSWER, FLAG_BLOW, FLAG_VERDICT, FLAG_WHISTLE, flagVerdict, mayFlag } from "./screen-picture.js";

const WIDTH = 160 / 3;
const DT = 1 / 60;
// As drawn (fp/js/view.js SNAP_TIME, js/gameday/motion.js releaseLag and FALL).
const SNAP_TIME = { gun: 0.3, pistol: 0.25, center: 0.14 };
const releaseLag = (b) => Math.min(0.1, 0.25 * ((b && b.T) || 0));
const LANDS = 0.5;
const GAINS = new Set(["complete", "run", "scramble"]);
const BIG = new Set(["td", "bigPlay", "int", "fumble", "sack"]);
const AHEAD = 0.2; // cues whose sound builds up to the moment go out this early
const LED = new Set(["throw", "lob"]);
const JUMP = 0.5; // more tape than this in one frame was skipped
const REPLAY_LEVEL = [0.9, 0.6, 0.4];
const TAIL = 0.5; // the loop holds 0.55 s on its last frame: what followed fits in that

const isWhistle = (c) => !!c.name && c.name.startsWith("whistle");
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const speedOf = (p) => Math.hypot(p.vx || 0, p.vy || 0);
const gap = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

export const canDirect = (s) => !!s && !!s.qb && Array.isArray(s.offense) && Array.isArray(s.defense) && Array.isArray(s.events) && !!s.byId && !!s.ball;

export function snapTime(s) {
  const stance = s.formDef && s.formDef.qb;
  const T = SNAP_TIME[stance] || (s.qb.y > s.los - 2.2 ? SNAP_TIME.center : SNAP_TIME.gun);
  const own = s.clock && s.clock.snap;
  if (!(own > 0)) return T;
  return T <= SNAP_TIME.center ? Math.min(own, SNAP_TIME.center) : Math.max(own, SNAP_TIME.pistol);
}

export { bounces };

// What the crowd makes of a finished play.
export function verdict(s, r = s.result) {
  if (!r) return null;
  if (flagVerdict(r)) return FLAG_VERDICT;
  if (r.kind === "int") return "int";
  if (r.turnover || r.kind === "fumble") return "fumble";
  if (r.td) return "td";
  if (r.kind === "sack") return "sack";
  if (r.kind === "incomplete") return "incomplete";
  if (!GAINS.has(r.kind)) return null;
  const y = r.yards || 0;
  if (y >= 20) return "bigPlay";
  if (Number.isFinite(s.togo) && y >= s.togo) return "firstDown";
  if ((s.down || 1) >= 3) return "stop";
  return y > 0 ? "complete" : "stop";
}

// How hard a tackle was, from how fast the two met.
export function hitFor(closing) {
  return closing > 13 ? "hitHeavy" : closing < 2.5 ? "hitLight" : "hit";
}
// A tackle played out before the whistle (sim/contact.js): closing speeds
// (yd/s) of a light and a heavy one, and seconds around it. Tacklers slow
// before contact, except on a quarterback nobody steered (`flatOut`).
export const TACKLE_SOUND = { light: 1.4, heavy: 7.5, heavyHit: 6, flatOut: 15, flatOutHit: 8.5, soft: 1.5, lands: 0, pile: 0.2, whistle: 0.25, whistleMine: 0.3, cheer: 0.05, breath: 0.5 };

export function tackleHit(T, flatOut = false) {
  const v = T.close || 0;
  const K = TACKLE_SOUND;
  if (T.kind === "hit") return v > (flatOut ? K.flatOutHit : K.heavyHit) ? "hitHeavy" : "hit";
  if (T.kind === "drag" || T.kind === "dive") return v < K.soft ? "hitLight" : "hit";
  return v > (flatOut ? K.flatOut : K.heavy) ? "hitHeavy" : v < K.light ? "hitLight" : "hit";
}
// How fast `d` and `c` came together along the line between them.
export function closingSpeed(c, d) {
  const dx = c.x - d.x;
  const dy = c.y - d.y;
  const l = Math.hypot(dx, dy);
  const rvx = (d.vx || 0) - (c.vx || 0);
  const rvy = (d.vy || 0) - (c.vy || 0);
  return l < 0.2 ? Math.hypot(rvx, rvy) : Math.max(0, (rvx * dx + rvy * dy) / l);
}

function nearest(list, p, reach = Infinity, ok = null) {
  let best = null;
  let bd = reach;
  for (const d of list) {
    if (d === p || (ok && !ok(d))) continue;
    const dd = gap(d, p);
    if (dd < bd) {
      bd = dd;
      best = d;
    }
  }
  return best;
}

export function createDirector(out, { dice = Math.random, early = fallsEarly } = {}) {
  let play = null;
  let feet = new Map();
  let stepAt = -1;
  let foot = 1;
  let pre = { s: null, seen: 0 };

  const drawn = () => ({ next: !!(out.next && out.next()), inside: !!out.ear.inside, game: out.game ? out.game() : null });
  const at = (p, more) => ({ x: p.x, y: p.y, self: p === play.s.qb, ...more });

  function cue(name, when, o = {}) {
    const c = { t: when, name, ...o };
    play.due.push(c);
    play.cues.push(c);
    return c;
  }
  function cheer(kind, when, facts = {}) {
    if (out.expect) out.expect(kind, facts);
    return cue(null, when, { crowd: kind, facts });
  }

  function emit(c, delay, scale = 1, again = false) {
    if (c.crowd) {
      if (!again) out.react(c.crowd, c.facts);
      else if (scale > 0.8 && BIG.has(c.crowd)) out.react(c.crowd, { ...c.facts, scale: 0.4, again: true });
      return;
    }
    if (again && scale < 0.5 && c.minor) return;
    const take = out.play(c, delay, scale, again);
    if (take && !c.clip) c.clip = take;
  }

  function flush(now, tempo) {
    const due = play.due;
    if (!due.length) return;
    play.due = due.filter((c) => {
      const early = LED.has(c.name) ? AHEAD : 0.03;
      if (c.t - early > now) return true;
      // (Long past: sound was off, or the page stood still.)
      if (now - c.t < (c.minor ? 0.4 : 1.5)) emit(c, Math.max(0, c.t - now) / tempo);
      return false;
    });
  }

  // ------------------------------------------------------------ the play

  function begin(s, now) {
    play = { s, now, seen: 0, due: [], cues: [], over: null, post: 0, engaged: new Set(), blocked: new Map(), clashed: false, clashAt: 0, scuffleAt: 0.9, blockAt: 0, thrown: false, caught: false, gave: false, faked: false, rose: false, breathAt: 1.2, tackler: null, speed: 0, replay: null, verdict: null, deep: false, thrownAt: 0, knockAt: 0 };
    feet = new Map();
    stepAt = -1;
    // Whatever happened before the snap is past.
    while (play.seen < s.events.length && s.events[play.seen].kind !== "snap") play.seen++;
    const qb = s.qb;
    const fly = snapTime(s);
    if (fly <= SNAP_TIME.center) cue("snapUnder", now, at(qb));
    else {
      cue("snapUnder", now, { x: s.ballX ?? qb.x, y: s.los, gain: 0.6, minor: true });
      cue("snap", now + fly, at(qb));
    }
    cue("gear", now + 0.05, at(qb, { minor: true }));
  }

  function carrierOf(s) {
    if (s.carrier && s.byId[s.carrier]) return s.byId[s.carrier];
    return s.qbRunner ? s.qb : null;
  }

  function onEvent(e, now) {
    const s = play.s;
    const qb = s.qb;
    const t = Math.max(now - 0.1, now - Math.max(0, s.t - e.t));
    switch (e.kind) {
      case "throw":
        thrown(t);
        break;
      case "set":
        cue("plant", t, at(qb, { minor: true }));
        break;
      case "hitch":
      case "climb":
        cue("plant", t, at(qb, { gain: 0.8, minor: true }));
        cue("gear", t + 0.03, at(qb, { minor: true }));
        break;
      case "tuck":
      case "scramble":
        cue("gear", t, at(qb, { gain: 1.3, minor: true }));
        cue("plant", t + 0.04, at(qb, { minor: true }));
        break;
      case "flag":
        // The crowd holds off while a flag is down.
        play.flagged = true;
        break;
      case "catch":
      case "int":
        caught(t, e.kind === "int");
        break;
      case "miss":
      case "escape": {
        if (t - (play.missAt ?? -9) < 0.4) break;
        play.missAt = t;
        const c = carrierOf(s) || qb;
        const foes = c.side === "D" ? s.offense : s.defense;
        const last = s.misses && s.misses[s.misses.length - 1];
        const d = (last && s.t - last.t0 < 0.2 && s.byId[last.id]) || nearest(foes, c, 4, (p) => p.down > 0) || nearest(foes, c, 4) || c;
        const lag = t - (play.caughtAt ?? -9) < 0.15 ? 0.12 : 0;
        play.missed = [cue("hitLight", t + lag, at(c, { gain: 1.5 })), cue("bodyfall", t + lag + 0.35, { x: d.x, y: d.y, gain: 0.7 })];
        if (play.flagged) break;
        if (c !== qb || s.qbRunner) {
          if (!(t - play.gasped < 2.5) && !(play.deep && t - (play.caughtAt ?? -9) < 1)) cheer("missed", t + 0.15);
          play.gasped = t;
        } else cue("breath", t + 0.3, { live: true });
        break;
      }
      default:
    }
  }

  function thrown(t) {
    const s = play.s;
    if (play.thrown) return;
    play.thrown = true;
    play.thrownAt = t;
    const ti = s.throwInfo || {};
    const b = s.ball;
    const target = ti.targetId && s.byId[ti.targetId];
    const lag = releaseLag(b);
    if (target && target.routeKey === "shovel") cue("handoff", t, at(s.qb, { gain: 1.2 }));
    else if (ti.type === "lob") cue("lob", t + lag, at(s.qb, { gain: ti.throwaway ? 0.8 : 1 }));
    else cue("throw", t + lag, at(s.qb, ti.type === "touch" ? { gain: 0.85, speed: 0.92 } : {}));
    if (ti.hit) cue("hit", t + 0.08, at(s.qb, { gain: 0.9 }));
    const depth = b.target ? b.target.y - s.los : 0;
    play.deep = !ti.throwaway && depth >= 15;
    if (out.ready && mayFlag(s)) out.ready(FLAG_VERDICT);
    if (play.deep && b.T > 1) cheer("rising", t + 0.15, { lead: b.T - 0.15 });
  }

  function caught(t, picked) {
    const s = play.s;
    if (play.caught) return;
    play.caught = true;
    play.caughtAt = t;
    const c = (s.carrier && s.byId[s.carrier]) || (s.result && s.byId[s.result.catcher || s.result.by]) || s.ball;
    const p = s.catchPoint || c;
    const soft = s.throwInfo && s.throwInfo.type === "lob";
    cue("catch", t, { x: p.x, y: p.y, gain: soft ? 0.85 : 1 });
    if (picked) cheer("int", t + 0.1);
    else if (s.phase !== "dead") {
      if (play.deep && !play.flagged) cheer("caught", t + 0.1);
      else out.drop();
    }
  }

  function watchLine(now) {
    const s = play.s;
    const rushers = s.rushers || [];
    let fighting = null;
    let n = 0;
    for (const r of rushers) {
      if (!r.rush || r.rush.phase !== "engaged") continue;
      if (dice() * ++n < 1) fighting = r;
      if (play.engaged.has(r.id)) continue;
      play.engaged.add(r.id);
      if (!play.clashed) {
        play.clashed = true;
        play.clashAt = now;
        cue("clash", now, { x: (r.x + (s.ballX ?? r.x)) / 2, y: r.y });
      } else if (now - play.clashAt > 0.12 && now - (play.knockAt || 0) > 0.15) {
        play.knockAt = now;
        cue("hitLight", now, { x: r.x, y: r.y, gain: 0.8, minor: true });
      }
    }
    // A line nobody measured still meets.
    if (!play.clashed && now > (s.drop && s.drop.run ? 0.4 : 0.7)) {
      play.clashed = true;
      play.clashAt = now;
      cue("clash", now, { x: s.ballX ?? s.qb.x, y: s.los, gain: 0.85 });
    }
    if (fighting && now >= play.scuffleAt && !s.tackle && (s.phase === "live" || now - play.thrownAt < 0.6)) {
      play.scuffleAt = now + 0.5 + dice() * 0.5;
      cue("scuffle", now, { x: fighting.x, y: fighting.y, minor: true });
    }
  }

  function watchBlocks(now) {
    const s = play.s;
    for (const d of s.defense) {
      const until = d.blockedUntil;
      if (!(until > s.t)) continue;
      const had = play.blocked.get(d.id);
      play.blocked.set(d.id, until);
      if (had > s.t || now < play.blockAt) continue;
      play.blockAt = now + 0.3;
      cue("hitLight", now, { x: d.x, y: d.y, gain: 0.75, minor: true });
    }
  }

  function watchBreath(now) {
    const s = play.s;
    if (s.phase !== "live" || now < play.breathAt || s.tackle) return;
    const pr = s.pressure;
    if (s.qbRunner && speedOf(s.qb) > 5) {
      play.breathAt = now + 0.9 + dice() * 0.3;
      cue("breath", now, { live: true, gain: 0.9 });
    } else if (pr && pr.level === "hurried") {
      play.breathAt = now + 1.6;
      cue("breath", now, { live: true });
    }
  }

  // How much the play has the crowd on its feet.
  function watchCrowd(now) {
    const s = play.s;
    const home = out.home();
    let v = 0;
    if (s.phase === "live") {
      const pr = s.pressure;
      if (!s.qbRunner && pr && pr.level !== "clean") v = home ? -0.05 : pr.level === "hurried" ? 0.25 : 0.12;
    } else if (s.phase === "air" && s.ball.T && !(s.throwInfo && s.throwInfo.throwaway)) {
      const k = clamp((s.t - s.ball.releaseT) / s.ball.T, 0, 1);
      v = (play.deep ? 0.3 : 0.08) * k;
    }
    const c = carrierOf(s);
    if (c && play.flagged) play.speed = Math.max(speedOf(c), play.speed * 0.95);
    else if (c && (s.phase === "yac" || s.phase === "live")) {
      const ours = c.side !== "D";
      const run = ours ? c.y - s.los : (s.catchPoint ? s.catchPoint.y : c.y) - c.y;
      const toGoal = ours ? 100 - c.y : c.y;
      const build = clamp((run - 4) / 30, 0, 0.45) + (toGoal < 20 && run > 3 ? 0.15 : 0);
      v = ours === home ? build : build * 0.3;
      if (ours === home && !play.rose && run > 12 && speedOf(c) > 5 && !nearest(ours ? s.defense : s.offense, c, 5)) {
        play.rose = true;
        cheer("rising", now, { lead: 2.5 });
      }
      play.speed = Math.max(speedOf(c), play.speed * 0.95);
    }
    out.lift(v);
  }

  // Contact: the hit now, and the next man to join in.
  function watchTackle(now) {
    const s = play.s;
    const T = s.tackle;
    if (!T) return;
    const c = s.byId[T.carrier] || s.qb;
    const d = s.byId[T.by];
    const sack = T.kind === "sack";
    if (!play.tackled) {
      play.tackled = true;
      play.helpers = 0;
      play.pileAt = now;
      if (now - (play.missAt ?? -9) < 0.1) {
        const kept = (q) => !play.missed.includes(q);
        play.due = play.due.filter(kept);
        play.cues = play.cues.filter(kept);
      }
      const lag = play.caught && now - play.caughtAt < 0.1 ? 0.1 : 0;
      if (sack) cue("sack", now, at(c, { from: d ? { x: d.x, y: d.y } : null, held: true }));
      else {
        const hit = (play.hit = tackleHit(T, c === s.qb && !s.free));
        cue(hit, now + lag, at(c, hit === "hitLight" ? { gain: 1.5, carry: "play" } : {}));
      }
      return;
    }
    if (!play.helpers && T.helpers && T.helpers.length && now - play.pileAt >= TACKLE_SOUND.pile && s.t < T.fallT) {
      play.helpers = 1;
      const h = s.byId[T.helpers[0].id] || c;
      cue("hitLight", now, { x: h.x, y: h.y, self: c === s.qb, gain: 0.9 });
    }
  }

  // ------------------------------------------------------------ the end

  function finish(now) {
    const s = play.s;
    const r = asPlayed(s.result);
    play.over = now;
    play.due = play.due.filter((c) => !c.minor || c.t <= now);
    play.cues = play.cues.filter((c) => !c.minor || c.t <= now);
    const kind = verdict(s, s.result);
    const flagged = kind === FLAG_VERDICT;
    play.verdict = kind;
    const facts = { why: r.why, deep: !!play.deep, pick6: !!r.pick6, yards: r.yards || 0, how: r.kind };
    let spot = s.qb;
    let whistle = 0.6;
    // He lands as the play ends, or after it where the fall is drawn then.
    const down = !!play.tackled && !!early(s);

    if (r.kind === "incomplete") {
      const tail = s.incompleteTail;
      const b = tail || s.ball;
      const t0 = tail ? tail.missT : s.t;
      const start = tail && Number.isFinite(tail.missTapeT) ? tail.missTapeT : now;
      if (TOUCHED.has(r.why)) cue(r.why === "dropped" ? "catch" : "tip", start, { x: b.x, y: b.y, gain: r.why === "dropped" ? 0.6 : 1 });
      const hits = missBounces(s, b, r.why, t0, drawn());
      hits.forEach((h, i) => cue("bounce", start + h.t, { x: h.x, y: h.y, gain: h.hard * (i ? 0.8 : 1), minor: i > 0, nth: i, ...(h.note ? { note: h.note } : null) }));
      spot = hits[0];
      cheer(kind, start + (TOUCHED.has(r.why) ? 0.1 : Math.min(0.5, hits[0].t)), facts);
      whistle = start - now + clamp(hits[0].t + 0.3, 0.5, 1.1);
    } else if (r.kind === "sack") {
      const d = r.by && s.byId[r.by];
      if (!play.tackled) cue("sack", now, at(s.qb, { from: d ? { x: d.x, y: d.y } : null, held: true }));
      cue("bodyfall", now + (down ? TACKLE_SOUND.lands : 0.4), at(s.qb, { held: true }));
      if (r.fumble) {
        cue("tip", now + 0.05, at(s.qb, { held: true }));
        stripBounces(s, drawn()).forEach((h, i) => cue("bounce", now + h.t, { x: h.x, y: h.y, gain: h.hard, held: true, nth: i, ...(i ? { minor: true } : null), ...(h.note ? { note: h.note } : null) }));
      }
      cheer(kind, now + (down ? TACKLE_SOUND.cheer : 0.12), facts);
      whistle = down ? TACKLE_SOUND.whistleMine : 0.55;
    } else if (kind) {
      if ((r.kind === "complete" || r.kind === "int") && !play.caught) caught(now, r.kind === "int");
      const c = (r.kind === "scramble" ? s.qb : s.byId[s.carrier] || s.byId[r.catcher] || (r.kind === "int" && s.byId[r.by])) || s.qb;
      spot = c;
      const mine = c === s.qb;
      const foes = c.side === "D" ? s.offense : s.defense;
      const wide = r.oob || (r.kind === "int" && (c.x < 0 || c.x > WIDTH));
      const scored = r.td || r.pick6;
      const slid = r.kind === "scramble" && !r.by && !r.oob && !r.td;
      const named = r.by && s.byId[r.by] && s.byId[r.by] !== c ? s.byId[r.by] : play.tackler && s.byId[play.tackler];
      const d = named || nearest(foes, c, 3);
      // A catch and a tackle on the same instant: the hit comes just after.
      const lag = play.caught && !(s.t - s.yacStart > 0.1) ? 0.12 : 0.04;
      if (scored) {
        whistle = 0.4;
        if (mine) cue("breath", now + 0.6, { live: true });
      } else if (wide) {
        if (d && (r.by || gap(c, d) < 1.5)) cue("hitLight", now + lag, at(c));
        cue("plant", now + 0.15, at(c, { minor: true }));
        whistle = 0.55;
      } else if (play.tackled) {
        cue("bodyfall", now + (down ? TACKLE_SOUND.lands : lag + (mine ? 0.3 : LANDS)), at(c, { gain: play.hit === "hitHeavy" ? 1.2 : 1 }));
        whistle = down ? (mine ? TACKLE_SOUND.whistleMine : TACKLE_SOUND.whistle) : mine ? 0.4 : 0.75;
      } else if (slid) {
        cue("slide", now, at(c));
        whistle = 0.55;
      } else {
        let closing = d ? Math.max(closingSpeed(c, d), play.speed * 0.5) : play.speed * 0.5;
        // (A run's film brakes before the tackle.)
        if (r.kind === "run") closing = Math.max(closing, 4 + Math.max(0, r.yards || 0) * 0.5);
        const hit = hitFor(closing);
        // Broken and made on the same instant: only the tackle is heard.
        if (now - (play.missAt ?? -9) < 0.1) {
          const kept = (q) => !play.missed.includes(q);
          play.due = play.due.filter(kept);
          play.cues = play.cues.filter(kept);
        }
        cue(hit, now + lag, at(c, hit === "hitLight" ? { gain: 1.5, carry: "play" } : {}));
        cue("bodyfall", now + lag + (mine ? 0.3 : LANDS), at(c, { gain: hit === "hitHeavy" ? 1.2 : 1 }));
        whistle = mine ? 0.4 : 0.75;
      }
      if (mine && !scored) cue("breath", now + (down ? TACKLE_SOUND.breath : 0.9), { live: true });
      if (flagged) {
        whistle = FLAG_BLOW;
        cheer(kind, now + FLAG_ANSWER, { ...facts, why: s.result.why, yards: s.result.yards || 0, how: s.result.kind });
      } else if (r.kind !== "int") cheer(kind, now + (scored || down ? TACKLE_SOUND.cheer : 0.2), facts);
      else if (r.pick6) cheer("int", now + 0.05, { ...facts, again: true });
    }
    // The official nearest the spot.
    cue(flagged ? FLAG_WHISTLE : BIG.has(kind) ? "whistleLong" : "whistle", now + whistle, { x: spot.x + (spot.x < WIDTH / 2 ? 4 : -4), y: spot.y + 5, held: r.kind === "sack" });
    out.lift(0);
  }

  // ------------------------------------------------------------ feet

  function footsteps(s, dt, now, scale) {
    const ear = out.ear;
    if (!ear.inside || dt <= 0) return;
    const name = out.step();
    const qb = s.qb;
    const stride = (p, self) => {
      const v = speedOf(p);
      let f = feet.get(p);
      if (!f) feet.set(p, (f = { k: dice() }));
      if (v < (self ? 1.2 : 3) || p.down > 0) {
        f.k = Math.min(f.k, 0.6);
        return;
      }
      // Steps a second: about 2.6 jogging, 4.2 sprinting.
      f.k += dt * clamp(2.2 + v * 0.24, 2.4, 4.4);
      if (f.k < 1) return;
      f.k %= 1;
      const gain = clamp(0.45 + v / 12, 0.5, 1.15);
      if (self) {
        foot = -foot;
        out.play({ name, x: p.x, y: p.y, self: true, pan: foot * 0.12, gain, minor: true, foot: true }, 0, scale);
        if (v > 5 && dice() < 0.3) out.play({ name: "gear", x: p.x, y: p.y, self: true, gain: 0.7, minor: true, foot: true }, 0.02, scale);
      } else if (now - stepAt > 0.14) {
        stepAt = now;
        out.play({ name, x: p.x, y: p.y, gain: gain * 0.9, minor: true, foot: true }, 0, scale);
      }
    };
    stride(qb, true);
    for (const list of [s.offense, s.defense]) {
      for (const p of list) {
        if (p === qb || Math.abs(p.x - ear.x) > 7 || Math.abs(p.y - ear.y) > 7) continue;
        stride(p, false);
      }
    }
  }

  // ------------------------------------------------------------ replay

  function replay(tape, dt, end) {
    const s = play.s;
    let rp = play.replay;
    const t = tape.t;
    const seek = (to) => {
      rp.t = to;
      rp.i = 0;
      rp.after = 0;
      rp.sorted = play.cues
        .filter((c) => !c.live && !isWhistle(c))
        .map((c) => ({ c, t: c.t > end ? afterTape(c, end, TAIL, drawn()) : c.t }))
        .filter((e) => e.t != null)
        .sort((a, b) => a.t - b.t);
      while (rp.i < rp.sorted.length && rp.sorted[rp.i].t < to - 0.02) rp.i++;
      stepAt = -1;
      feet = new Map();
    };
    const fresh = t < 0.15;
    if (!rp || rp.key !== tape.key || t < rp.t - 0.01 || t - rp.t > JUMP) {
      const moved = !!rp && rp.key === tape.key;
      if (!moved) rp = play.replay = { loop: -1, key: tape.key };
      if (play.hold === undefined) play.hold = play.post < 0.6 ? 1 : 0;
      seek(fresh ? 0 : t);
      rp.t = t;
      // Held on the last frame at first, the replay is silent until it starts over.
      if (fresh) rp.loop++;
      else if (rp.loop < 0 && t < end - 0.03) rp.loop = 0;
      if (rp.loop >= 0) {
        // Whatever was still to come of the play itself gives way.
        for (const c of play.due) if (c.crowd || isWhistle(c)) emit(c, 0);
        play.due = [];
        out.cut();
      }
    }
    if (tape.paused) return;
    const level = rp.loop < 0 ? 0 : REPLAY_LEVEL[Math.min(rp.loop, REPLAY_LEVEL.length - 1)];
    const moved = t - rp.t;
    rp.t = t;
    let clock = t;
    // The tape stops where the play did; what followed plays on over its end.
    const ended = t >= end - 0.03;
    if (ended) {
      rp.after += dt;
      clock = t + rp.after;
    }
    if (level && (moved > 0 || ended)) {
      while (rp.i < rp.sorted.length && rp.sorted[rp.i].t <= clock + 0.02) {
        const e = rp.sorted[rp.i++];
        if (clock - e.t < 0.3) emit(e.c, 0, level, true);
      }
      if (moved > 0 && rp.loop < 2) footsteps(s, moved, t, level);
    }
  }

  // ------------------------------------------------------------ each frame

  return {
    get owned() {
      return play ? play.s : null;
    },
    get cues() {
      return play ? play.cues : [];
    },
    get verdict() {
      return play ? play.verdict : null;
    },
    get over() {
      return !!play && play.over !== null;
    },
    // Whether the director blows, or has just blown, this play's whistle.
    get whistling() {
      return !!play && (play.over === null || play.post < 1.6);
    },
    // Whether the end of the play is still sounding over a cut to the replay.
    get sounding() {
      if (!play) return false;
      if (play.over === null) return play.s.phase === "dead";
      if (play.replay && play.replay.loop >= 0) return false;
      return play.post < (play.hold ?? 1);
    },
    // The picture has moved on from the replay.
    leaveReplay() {
      if (!play || !play.replay) return;
      if (play.replay.loop >= 0 && out.cutReplay) out.cutReplay();
      play.replay = null;
    },
    reset() {
      play = null;
      pre = { s: null, seen: 0 };
    },
    // Whether this play is the director's. `ready`: it can take a new one,
    // which it does only from the play's start.
    owns(s, ready, frames = null) {
      if (play && play.s === s) return true;
      play = null;
      if (!ready || !canDirect(s) || s.phase === "presnap" || (s.result && s.result.kind === "delay")) return false;
      if ((frames != null ? frames * DT : s.t) > JUMP || !s.events.some((e) => e.kind === "snap")) return false;
      begin(s, 0);
      return true;
    },
    // f: { s, frames (recorded so far), film, tape, dt, tempo, ready }
    tick(f) {
      const s = f.s;
      if (!canDirect(s)) {
        play = null;
        return;
      }
      if (play && play.s !== s) play = null;
      if (s.phase === "presnap") {
        if (pre.s !== s) pre = { s, seen: s.events.length };
        for (; pre.seen < s.events.length; pre.seen++) {
          const k = s.events[pre.seen].kind;
          if (f.ready && (k === "motion" || k === "shift")) {
            const m = s.motionMan && s.byId[s.motionMan];
            if (m) out.play({ name: "gear", x: m.x, y: m.y, minor: true, carry: "near" }, 0, 1);
          }
        }
        return;
      }
      const clock = f.frames != null ? f.frames * DT : s.t;
      if (!play && (f.tape || !this.owns(s, f.ready, f.frames))) return;
      const tempo = f.tempo || 1;

      if (play.over === null) {
        const prev = play.now;
        const now = Math.max(prev, clock);
        const jumped = now - prev > JUMP;
        play.now = now;
        if (f.film && f.film.tackler) play.tackler = f.film.tackler;
        for (; play.seen < s.events.length; play.seen++) onEvent(s.events[play.seen], now);
        if (jumped) play.due = [];
        if (s.throwInfo && !play.thrown && s.phase !== "live") thrown(now);
        if (s.rpoGave && !play.gave) {
          play.gave = true;
          cue("handoff", now, at(s.qb));
        }
        const fake = s.drop && s.drop.fake;
        if (fake && !play.faked && now >= fake) {
          play.faked = true;
          cue("gear", now, at(s.qb, { gain: 1.3, minor: true }));
        }
        const tail = s.incompleteTail;
        const done = !!s.result && (!!tail || (s.phase === "dead" && !f.film && !s.runAwaitingFilm));
        if (done) {
          finish(now);
        } else {
          if (!play.caught && s.phase === "yac" && s.catchKind) caught(now, s.catchKind === "int");
          if (s.tackle) watchTackle(now);
          watchLine(now);
          watchBlocks(now);
          watchBreath(now);
          watchCrowd(now);
          footsteps(s, now - prev, now, 1);
        }
        flush(now, tempo);
        return;
      }

      play.post += f.dt;
      const now = play.over + play.post;
      if (!f.tape && s.incompleteTail && f.film) footsteps(s, f.dt, now, 0.7);
      if (f.tape) {
        // Out of the helmet, his breathing stops.
        if (!out.ear.inside && play.due.some((c) => c.live)) play.due = play.due.filter((c) => !c.live);
        replay(f.tape, f.dt, Math.max(play.over, f.tape.duration || clock));
      } else play.replay = null;
      if (play.due.length) flush(now, 1);
    },
  };
}
