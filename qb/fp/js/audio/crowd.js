// First Person's crowd. Three beds (murmur, excitement, roar) follow the
// situation and what is happening on the field; reactions answer it. Each
// bed's two takes sit in stands on opposite sides of the bowl, so the crowd
// turns around the listener as he looks about.
import { crowdTarget } from "../../../js/audio/plan.js";
import { db, glide } from "./mixer.js";
import { standGain, standPan } from "./space.js";

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth = (a, b, v) => {
  const k = clamp01((v - a) / (b - a));
  return k * k * (3 - 2 * k);
};

// Makes up for the shared crowd chain and the mixer, so 1 is about the
// bank's own loudness.
export const MAKEUP = 4;
// Level of each bed at full, in dB against the bank's -20 LUFS.
const BED = { murmur: -3.5, excite: -2.5, roar: 3.5 };
// Where each bed's two takes sit (bearings), turned apart between beds.
const SEATS = { murmur: [0.25, Math.PI + 0.25], excite: [-0.6, Math.PI - 0.6], roar: [0.75, Math.PI + 0.75] };
// Reactions at full, in dB against the bank's -18 LUFS momentary.
const SHOT = 5.5;
const SHOT_TRIM = { "react.applause": -4, "react.ooh": -2.5, "react.groan": -2.5, "react.boo": -4, "react.rise": -4, "react.cheer": -3, "react.big": -1, horn: -9 };
const LATE = 0.6; // a reaction decoded later than this is left out

// How worked up the crowd is, 0..1, in a situation.
export function energyOf(s) {
  const t = crowdTarget(s);
  return clamp01(t.roar + 0.25 * t.chant);
}

// The three beds' levels for an energy and the murmur's share.
export function bedLevels(energy, murmur = 0.6) {
  const e = clamp01(energy);
  return {
    murmur: db(BED.murmur) * Math.max(0.7, murmur / 0.6) * (1 - 0.55 * smooth(0.3, 0.9, e)),
    excite: db(BED.excite) * smooth(0.05, 0.5, e) * (1 - 0.5 * smooth(0.6, 1, e)),
    roar: db(BED.roar) * smooth(0.3, 1, e),
  };
}

const shot = (clip, gain = 1, delay = 0) => ({ clip, gain, delay });

// What the crowd does about `kind`. Most of the building roots for the home
// team. x: { offenseHome, down, why, deep, pick6, yards }.
// Returns { shots, swell, hold, weight }.
export function reactionTo(kind, x = {}) {
  const home = !!x.offenseHome;
  const big = (x.down || 1) >= 3;
  const r = (shots, swell, weight, hold = 1.5) => ({ shots, swell, weight, hold });
  switch (kind) {
    case "td":
      return home ? r([shot("react.td"), shot("horn", 1, 0.5)], 1, 5, 4) : r([shot("react.groan"), shot("react.cheer", 0.35, 0.3), shot("react.boo", 0.5, 1.8)], 0.1, 5, 2.5);
    case "bigPlay":
      return home ? r([shot("react.big", 0.95)], 0.8, 4, 2) : r([shot("react.ooh", 0.8), shot("react.cheer", 0.3, 0.25)], 0.15, 4);
    case "firstDown":
      return home ? r([shot("react.cheer", 0.85), shot("react.applause", 0.6, 0.4)], 0.55, 3) : r([shot("react.cheer", 0.25, 0.2)], 0.2, 3);
    case "complete":
      return home ? r([shot("react.applause", 0.6)], 0.35, 2, 1) : r([], 0.2, 2, 1);
    case "incomplete": {
      if (!home) return big ? r([shot("react.big", 0.85)], 0.7, 3) : r([shot("react.cheer", 0.6)], 0.4, 2, 1);
      if (x.why === "thrown away") return r([shot("react.ooh", 0.35)], 0.15, 2, 1);
      if (x.why === "dropped" || x.deep) return r([shot("react.groan", 0.8)], 0.15, 2, 1.2);
      return r([shot("react.ooh", big ? 0.85 : 0.65)], 0.2, 2, 1);
    }
    case "stop": // a run or catch for nothing
      if (!home) return big ? r([shot("react.big", 0.85)], 0.7, 3) : r([shot("react.cheer", 0.65)], 0.45, 2, 1);
      return r([shot("react.groan", big ? 0.7 : 0.45)], 0.15, 2, 1);
    case "sack":
      return home ? r([shot("react.groan", 0.95)], 0.12, 4) : r([shot("react.big")], 0.9, 4, 2.2);
    case "int":
    case "fumble":
      if (x.pick6) return home ? r([shot("react.groan"), shot("react.boo", 0.6, 1.2)], 0.15, 5, 2.5) : r([shot("react.td"), shot("horn", 1, 0.5)], 1, 5, 4);
      return home ? r([shot("react.groan"), shot("react.boo", 0.6, 1.4)], 0.15, 5, 2) : r([shot("react.td", 0.9)], 0.95, 5, 3);
    case "penaltyOffense":
      return home ? r([shot("react.boo", 0.7)], 0.2, 2) : r([shot("react.cheer", 0.7)], 0.5, 2);
    case "penaltyDefense":
      return home ? r([shot("react.cheer", 0.7)], 0.45, 2) : r([shot("react.boo", 0.8)], 0.3, 2);
    // While the play is still going.
    case "caught":
      return home ? r([shot("react.cheer", 0.7)], 0.65, 1, 0.8) : r([shot("react.ooh", 0.6)], 0.4, 1, 0.8);
    case "missed":
      return r([shot("react.ooh", 0.7)], 0.7, 1, 0.6);
    case "rising":
      return r([shot("react.rise", 0.8)], 0, 1, 0);
    default:
      return r([], 0, 0, 0);
  }
}

// The reactions a down is likely to draw, most likely first.
export function likelyReactions(s = {}) {
  const kinds = s.offenseHome ? ["complete", "caught", "firstDown", "incomplete", "bigPlay", "sack", "td", "rising", "missed"] : ["incomplete", "caught", "firstDown", "sack", "bigPlay", "int", "rising", "missed", "td"];
  const out = new Set();
  for (const k of kinds) for (const sh of reactionTo(k, s).shots) out.add(sh.clip);
  if (s.offenseHome) out.add("react.groan");
  return [...out];
}

// dest: where the crowd goes (the shared engine's crowd bus).
export function createCrowd(ctx, dest, bank, { dice = Math.random, log = () => {} } = {}) {
  const gainNode = (v, to) => {
    const g = ctx.createGain();
    g.gain.value = v;
    if (to) g.connect(to);
    return g;
  };
  const panner = (v, to) => {
    if (!ctx.createStereoPanner) return gainNode(0.707, to);
    const p = ctx.createStereoPanner();
    p.pan.value = v;
    p.connect(to);
    return p;
  };
  const out = gainNode(db(MAKEUP), dest);
  const dip = gainNode(1, out);
  const beds = gainNode(1, dip);
  const shots = gainNode(1, out);

  const layers = {};
  const seats = [];
  let situation = {};
  let lift = 0; // added while the play builds
  let swell = null; // { level, until }
  let rate = 1;
  let live = [];
  let last = null; // { kind, weight, at }
  let ear = { x: 26.67, y: 20, z: 1.9, yaw: Math.PI / 2, inside: true };
  let placed = null;
  let waiting = 0;
  let gen = 0;

  // Outside the helmet the bowl sits fixed around the picture.
  const seatPan = (bearing, i) => (ear.inside ? standPan(ear, bearing) : i ? 0.7 : -0.7);
  const seatGain = (bearing) => 0.707 * (ear.inside ? standGain(ear, bearing) / 0.9 : 1);

  function start() {
    if (layers.murmur) return;
    for (const name of Object.keys(BED)) {
      const takes = bank.takes(`bed.${name}`);
      if (!takes.length) continue;
      const g = gainNode(0, beds);
      layers[name] = { g, v: 0 };
      SEATS[name].forEach((bearing, i) => {
        const c = takes[i % takes.length];
        if (!c.buf) return;
        const src = ctx.createBufferSource();
        src.buffer = c.buf;
        src.loop = true;
        src.loopStart = c.s;
        src.loopEnd = c.s + c.d;
        src.playbackRate.value = rate;
        const p = panner(seatPan(bearing, i), g);
        const sg = gainNode(seatGain(bearing), p);
        src.connect(sg);
        src.start(ctx.currentTime, c.s + c.d * ((dice() * 0.4 + i * 0.5) % 1));
        seats.push({ src, p, g: sg, bearing, i });
      });
    }
    apply(2);
  }

  function apply(seconds) {
    if (!layers.murmur) return;
    const t = crowdTarget(situation);
    let e = energyOf(situation) + lift;
    if (swell) e = swell.level;
    const lv = bedLevels(e, swell && swell.level > 0.5 ? 0.6 : t.murmur);
    for (const [name, l] of Object.entries(layers)) {
      if (Math.abs(lv[name] - l.v) < 0.004) continue;
      l.v = lv[name];
      glide(l.g.gain, l.v, ctx.currentTime, Math.max(0.03, seconds / 3));
    }
  }

  function fade(v, time = 0.25) {
    const now = ctx.currentTime;
    glide(v.g.gain, 0, now, time / 3);
    try {
      v.src.stop(now + time * 1.6);
    } catch {}
    v.end = now;
  }

  function voice(c, at, level, pan, skip, weight) {
    const src = ctx.createBufferSource();
    src.buffer = c.buf;
    src.playbackRate.value = rate;
    const g = gainNode(level, panner(pan, shots));
    if (skip > 0) {
      g.gain.setValueAtTime(0, at);
      g.gain.linearRampToValueAtTime(level, at + 0.25);
    }
    src.connect(g);
    src.start(at, c.s + skip, c.d - skip);
    const v = { src, g, weight, group: c.group, end: at + (c.d - skip) / rate };
    live.push(v);
    return v;
  }

  // One reaction, wide: two takes from either side when both are to hand,
  // or one take twice, offset.
  function play(sh, scale, weight, lead) {
    const first = bank.pick(sh.clip);
    if (!first) return;
    const asked = ctx.currentTime;
    const mine = gen;
    const go = (c) => {
      if (!c || mine !== gen) return;
      const now = ctx.currentTime;
      const late = now - asked;
      if (late > LATE + sh.delay) return;
      const at = now + Math.max(0, sh.delay - late);
      const level = db(SHOT + (SHOT_TRIM[sh.clip] || 0)) * sh.gain * scale;
      if (sh.clip === "horn") return void voice(c, at, level, 0, 0, weight);
      // A build-up is joined partway so it peaks when the ball arrives.
      const skip = lead != null && sh.clip === "react.rise" ? Math.max(0, Math.min(c.hit - 0.5, c.hit - lead)) : 0;
      const other = bank.takes(sh.clip).find((o) => o !== c && o.buf);
      const side = dice() < 0.5 ? -1 : 1;
      voice(c, at, level * 0.72, side * 0.55, skip, weight);
      if (other) voice(other, at + 0.04, level * 0.7, -side * 0.55, skip, weight);
      else voice(c, at + 0.07, level * 0.66, -side * 0.55, skip, weight);
    };
    const got = bank.cut(first);
    if (got && got.then) {
      waiting++;
      got.then((c) => {
        waiting--;
        go(c);
      });
    } else go(got);
  }

  return {
    start,
    get on() {
      return !!layers.murmur;
    },
    get busy() {
      return waiting > 0;
    },
    get energy() {
      return swell ? swell.level : clamp01(energyOf(situation) + lift);
    },
    get situation() {
      return situation;
    },
    setSituation(s) {
      const was = situation.phase;
      situation = { ...situation, ...s };
      if (s.phase && s.phase !== "live") lift = 0;
      // The swell after a play holds through the whistle.
      if (swell && situation.phase !== "dead" && situation.phase !== "live") swell = null;
      if (situation.phase === "huddle" && was !== "huddle") last = null;
      apply(situation.phase === "line" ? 0.9 : situation.phase === "live" ? 0.7 : 1.6);
    },
    // How much the play in progress has the crowd up, added to its energy.
    setLift(v) {
      v = Math.max(-0.5, Math.min(0.6, v));
      if (Math.abs(v - lift) < 0.04) return;
      const up = v > lift;
      lift = v;
      if (!swell) apply(up ? 0.6 : 1.2);
    },
    // o: extra facts for reactionTo, plus scale (level) and lead.
    react(kind, o = {}) {
      if (!layers.murmur) return false;
      const now = ctx.currentTime;
      const r = reactionTo(kind, { ...situation, ...o });
      if (!r.weight) return false;
      // The same news twice, or smaller news on its heels, adds nothing.
      const echo = o.scale != null; // a replay's quieter answer
      if (last && !o.again && r.weight > 1 && last.weight > 1 && now - last.at < 2.5 && (r.weight < last.weight || kind === last.kind)) return false;
      live = live.filter((v) => v.end > now);
      for (const v of live) if (v.group === "react.rise" || (r.weight > 1 && v.weight <= r.weight)) fade(v, v.group === "react.rise" ? 0.4 : 0.6);
      live = live.filter((v) => v.end > now);
      const scale = o.scale ?? 1;
      for (const sh of r.shots) play(sh, scale, r.weight, o.lead);
      if (r.weight > 1 && !echo) last = { kind, weight: r.weight, at: now };
      if (r.swell) {
        const base = energyOf({ ...situation, phase: "dead" });
        const level = r.weight > 1 ? r.swell : Math.max(energyOf(situation) + lift, r.swell);
        swell = { level: o.scale != null ? base + (level - base) * scale : level, until: now + r.hold };
        apply(r.weight > 1 ? 0.35 : 0.5);
      }
      log(`crowd.${kind}`, { shots: r.shots.map((s) => s.clip.replace("react.", "")).join("+") || "swell" });
      return true;
    },
    // A build-up that came to nothing.
    drop() {
      for (const v of live) if (v.group === "react.rise" && v.end > ctx.currentTime) fade(v, 0.4);
    },
    // The crowd gives way under a hard sound.
    dip(depth, at) {
      const g = dip.gain;
      g.cancelScheduledValues(at);
      g.setTargetAtTime(depth, at, 0.015);
      g.setTargetAtTime(1, at + 0.22, 0.12);
    },
    setRate(r) {
      // The crowd slows less than the field does.
      const next = 1 - (1 - r) * 0.6;
      if (next === rate) return;
      rate = next;
      for (const v of [...seats, ...live]) glide(v.src.playbackRate, rate, ctx.currentTime, 0.1);
    },
    hush() {
      gen++;
      for (const v of live) if (v.end > ctx.currentTime) fade(v, 0.5);
      live = [];
      swell = null;
      lift = 0;
      last = null;
      apply(1.5);
    },
    prepare() {
      bank.warm(likelyReactions(situation));
    },
    tick(listener) {
      if (!layers.murmur) return;
      const now = ctx.currentTime;
      if (swell && now >= swell.until) {
        swell = null;
        apply(4);
      }
      ear = listener;
      if (placed && placed.inside === ear.inside && Math.abs(placed.yaw - ear.yaw) < 0.03 && Math.abs(placed.x - ear.x) < 1.5 && Math.abs(placed.y - ear.y) < 3) return;
      placed = { inside: ear.inside, yaw: ear.yaw, x: ear.x, y: ear.y };
      for (const s of seats) {
        if (s.p.pan) glide(s.p.pan, seatPan(s.bearing, s.i), now, 0.08);
        glide(s.g.gain, seatGain(s.bearing), now, 0.15);
      }
    },
  };
}
