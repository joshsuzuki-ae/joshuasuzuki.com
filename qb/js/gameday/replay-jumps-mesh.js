// The mesh ease (createMeshEase in motion.js) on a tape that carries its
// recording (qb/fp/js/motion/replay-jumps-mesh.js). The ease is played through
// once over the recorded steps, as live play at full speed would run it,
// and read back by tape time. The same moment then draws the same however
// it was reached: played, paused, scrubbed, restarted, held on a caption
// or slowed down.
import { DT } from "../sim/engine.js";

// A recorded step holds seven numbers a man (x, y, facing, vx, vy, ...) and
// ends with the phase.
const SLOTS = 7;
const PHASES = ["live", "air", "yac", "dead"];
const RATE = 10; // per second, as in createMeshEase
const GONE = 1e-4;

const baked = new WeakMap();

function put(p, f, i) {
  const k = i * SLOTS;
  p.x = f[k];
  p.y = f[k + 1];
  p.vx = f[k + 3];
  p.vy = f[k + 4];
}

// `rules`: { momentOf, rides(moment) } from motion.js.
function bake(rec, back, rules) {
  const { state: s, frames } = rec;
  const qi = s.offense.indexOf(s.qb), bi = s.offense.indexOf(back);
  const d = s.drop;
  if (qi < 0 || bi < 0 || !d || d.run) return null;
  // Copies of the two men, so the ones on screen stay where they are.
  const qb = Object.create(s.qb), b = Object.create(back);
  const st = { ...s, qb, offense: s.offense.map((p, i) => (i === qi ? qb : i === bi ? b : p)) };
  const until = d.mesh && (d.rpo || d.option) ? d.shovel || d.mesh : 0;
  const holds = !!s.rpoGave && !s.carrier;
  const level = [], on = [];
  const a = 1 - Math.exp(-DT * RATE);
  let k = 0;
  for (let i = 0; i < frames.length; i++) {
    const t = (i + 1) * DT;
    if (!holds && t >= until && k < GONE) break;
    const f = frames[i];
    put(qb, f, qi);
    put(b, f, bi);
    const at = { t, step: i, fraction: 0, phase: PHASES[f[f.length - 1]] ?? "live" };
    const to = rules.rides(rules.momentOf(rec.view(st, at), at)) ? 1 : 0;
    k += (to - k) * a;
    level.push(k);
    on.push(to);
  }
  return { level, on };
}

function fits(rec, state) {
  const s = rec && rec.state, f = rec && rec.frames;
  return !!s && !!f && f.length > 0 && typeof rec.view === "function" && !!s.qb && !!s.offense && !!s.defense &&
    s.offense === state.offense && f[0].length === (s.offense.length + s.defense.length) * SLOTS + 5;
}

// How far in the back has stepped (0 to 1) at the moment `tape` shows, or
// null when the tape carries no recording of this play.
export function meshOnTape(state, back, tape, rules) {
  const rec = tape && tape.recording;
  if (!rec || !fits(rec, state)) return null;
  let c = baked.get(rec);
  if (!c || c.first !== rec.frames[0] || c.n !== rec.frames.length || c.back !== back) {
    c = { first: rec.frames[0], n: rec.frames.length, back, curve: bake(rec, back, rules) };
    baked.set(rec, c);
  }
  if (!c.curve) return 0;
  const { level, on } = c.curve;
  const i = Math.max(0, Math.min(rec.frames.length - 1, Math.floor(tape.step) || 0));
  if (i >= level.length) return 0;
  const part = Math.min(1, Math.max(0, tape.fraction || 0));
  if (!part || i + 1 >= rec.frames.length) return level[i];
  return level[i] + ((on[i + 1] || 0) - level[i]) * (1 - Math.exp(-part * DT * RATE));
}
