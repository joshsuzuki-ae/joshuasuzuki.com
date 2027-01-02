// What an easer had drawn at each step of a scrubbable tape (tape-scrub.js),
// kept as the tape plays forward and put back when that step is sought
// again. Playing on from there eases as it always does, and a step never
// played is sought as it always was.
import { DT } from "../sim/engine.js";
import { scrubbable } from "./tape-scrub.js";

const SEEK = 0.1; // seconds; a longer forward jump is a seek, as in gfx/anim/driver.js
const GAP = 6; // steps between two kept frames that may be filled in
const NEAR = 3; // steps a kept frame stands in for where only one side has one
const OPENS = 6; // steps into the tape that still count as its start
const SETTLES = 120; // steps after which a run begun mid-tape is as good as one from the start
const LONGEST = 3600; // steps kept at most
const DUST = 1e-3; // steps
const VIEWS = 4; // views kept of one play; First Person draws three

export const mix = (a, b, k) => a + (b - a) * k;

// kind.keep(sample) fills `sample` with what the easer carries now.
// kind.recall(a, b, k) puts back what lies k of the way from a to b.
export function createTapeMemory(kind) {
  let of = null, views = [], view = null, index = new Map();
  let on = false, last = NaN, at = 0, held = false, wall = 0;
  // The run being played: where it began, and whether it agrees with what is kept.
  let from = 0, run = 0, kept = -1, synced = false;

  // Lower is better: a run that began earlier has eased for longer.
  const rank = (f, i) => (i - f >= SETTLES ? 0 : f);
  const before = (i) => { for (let j = i; j >= 0 && j >= i - GAP; j--) if (view.at[j]) return view.at[j]; return null; };
  const after = (i) => { for (let j = Math.max(0, i); j <= i + GAP; j++) if (view.at[j]) return view.at[j]; return null; };

  function find(x, near = NEAR) {
    const i = Math.floor(x + DUST);
    let a = before(i), b = after(i + 1);
    if (a && a.x > x + DUST) { b = a; a = before(i - 1); }
    if (a && x - a.x <= DUST) return [a, a, 0];
    if (b && b.x - x <= DUST) return [b, b, 0];
    if (a && b && b.i - a.i <= GAP) return [a, b, (x - a.x) / (b.x - a.x)];
    if (a && x - a.x <= near && (!b || x - a.x <= b.x - x)) return [a, a, 0];
    if (b && b.x - x <= near) return [b, b, 0];
    return null;
  }

  function store() {
    const i = Math.floor(at + DUST);
    if (i < 0 || i >= LONGEST) return;
    const mine = rank(from, i), was = view.at[i] || before(i);
    if (was && was.run !== run && was.rank < mine) { synced = false; kept = -1; return; }
    // Frames an earlier run left between this run's own would not join up.
    if (kept >= 0 && i - kept <= GAP) for (let j = kept + 1; j < i; j++) view.at[j] = undefined;
    const s = (view.at[i] ||= {});
    kind.keep(s);
    s.x = at; s.i = i; s.rank = mine; s.run = run;
    kept = i;
    synced = true;
  }

  function begin(f, agrees) { run++; from = f; kept = -1; synced = agrees; }

  return {
    // Where each man of the play sits in a sample.
    index: (id) => index.get(id),
    get size() { return index.size; },
    get on() { return on; },
    // Once a frame, before `step`. `eyes`: whose eyes the picture is in.
    frame(play, lead, eyes, scale, dt) {
      on = scrubbable(play) && Array.isArray(play.offense) && Array.isArray(play.defense);
      if (!on) { last = NaN; return; }
      if (play.offense !== of) {
        of = play.offense; views = []; view = null; last = NaN;
        index = new Map([...play.offense, ...play.defense].map((p, i) => [p.id, i]));
      }
      const who = eyes ?? null;
      // The helmet replay moves men off the lens and the teach tape's
      // helmet view does not, so each keeps its own. From outside, both
      // tapes place everyone alike and share.
      const teach = who !== null && play.teachTape === true;
      let v = views.find((w) => w.who === who && w.teach === teach && w.scale === scale);
      if (!v) { views.push((v = { who, teach, scale, at: [] })); if (views.length > VIEWS) views.shift(); }
      if (v !== view) { view = v; last = NaN; }
      at = Math.round(play.t / DT) - 1 + lead / DT;
      held = !!play.tapeHeld;
      wall = dt;
    },
    // The easer was cleared from outside.
    lost() { last = NaN; },
    // Runs one frame of the easer. `ease(cut, still)` calls it; `still`
    // asks for no time to pass.
    step(cut, ease) {
      if (!on) return ease(cut, false);
      const fresh = Number.isNaN(last), d = fresh ? 0 : at - last;
      const seek = d < -DUST || d * DT > Math.min(0.25, Math.max(SEEK, wall * 4 + 0.02));
      const still = !fresh && Math.abs(d) <= DUST;
      last = at;
      if (cut || seek || fresh) {
        // Another camera on the same moment: nothing moves.
        if (still && synced) return ease(false, true);
        const hit = find(at);
        if (hit) {
          kind.recall(hit[0], hit[1], hit[2]);
          begin(hit[0].rank, true);
          return ease(false, true);
        }
        begin(at <= OPENS ? 0 : at, false);
        ease(cut, false);
        if (from === 0) store();
        return;
      }
      if (still) return ease(cut, false);
      // Dragged forward over what was kept, show that again.
      if (held && synced) {
        const hit = find(at, 0);
        if (hit && hit[0].rank <= rank(from, hit[0].i) && hit[1].rank <= rank(from, hit[1].i)) {
          kind.recall(hit[0], hit[1], hit[2]);
          begin(hit[0].rank, true);
          return ease(false, true);
        }
      }
      ease(cut, false);
      store();
    },
  };
}

const pairs = (m) => [...m].map(([id, v]) => [id, v[0], v[1]]);
const engaged = (p) => (p.rush ? p.rush.phase === "engaged" : !!(p.block && p.block.engaged));
const row = (rows, id) => rows.find((r) => r[0] === id);

// createApart (motion.js) with that memory. Call `frame` before `update`.
export function rememberApart(apart) {
  let C = null, list = null;
  const mem = createTapeMemory({
    keep(s) {
      const o = (s.off ||= new Float32Array(mem.size * 4));
      o.fill(NaN);
      for (const [id, v] of C.off) {
        const i = mem.index(id);
        if (i === undefined) continue;
        const m = C.moved.get(id), q = i * 4;
        o[q] = v[0]; o[q + 1] = v[1];
        o[q + 2] = m ? m[0] : 0; o[q + 3] = m ? m[1] : 0;
      }
      let jolts = null;
      for (const [id, c] of C.jolts) if (c.active) (jolts ||= []).push({ id, dx: c.pos[0] - c.tx, dy: c.pos[1] - c.ty, vx: c.vel[0], vy: c.vel[1], t: c.t, role: c.role });
      const room = C.room();
      s.more = null;
      if (jolts || C.glides.size || C.pairShift.size || C.shiftedByPair.size || (room && room.size)) {
        s.more = {
          jolts: jolts || [],
          glides: pairs(C.glides),
          pairs: pairs(C.pairShift),
          shifted: [...C.shiftedByPair],
          room: room ? [...room].map(([id, v]) => [id, v.x, v.y, v.side]) : [],
        };
      }
    },
    recall(a, b, k) {
      apart.reset();
      const near = k < 0.5 ? a : b, far = near === a ? b : a, w = near === a ? k : 1 - k;
      const A = near.off, B = far.off, M = near.more, F = w > 0 ? far.more : null;
      const room = M && M.room.length ? C.room(true) : null;
      for (const it of list) {
        const p = it.p, id = p.id, i = mem.index(id);
        if (i === undefined) continue;
        const q = i * 4;
        if (Number.isNaN(A[q])) continue;
        const join = w > 0 && !Number.isNaN(B[q]);
        const x = join ? mix(A[q], B[q], w) : A[q], y = join ? mix(A[q + 1], B[q + 1], w) : A[q + 1];
        C.off.set(id, [x, y]);
        if (A[q + 2] || A[q + 3]) C.moved.set(id, [A[q + 2], A[q + 3]]);
        const role = p.rush ? "rush" : p.block ? "block" : null;
        if (role && !it.fixed) {
          const tx = it.x + x, ty = it.y + y, vx = p.vx || 0, vy = p.vy || 0;
          const c = { pos: [tx, ty], vel: [vx, vy], tx, ty, ox: it.x, oy: it.y, tx0: tx, ty0: ty, vTx: vx, vTy: vy, wasEng: engaged(p), active: false, t: 0, role };
          const j = M && M.jolts.find((r) => r.id === id);
          if (j) {
            const f = F && F.jolts.find((r) => r.id === id);
            c.pos[0] += mix(j.dx, f ? f.dx : 0, w); c.pos[1] += mix(j.dy, f ? f.dy : 0, w);
            c.vel[0] = j.vx; c.vel[1] = j.vy; c.t = j.t; c.role = j.role; c.active = true;
          }
          C.jolts.set(id, c);
        }
        if (!M) continue;
        let r = row(M.glides, id);
        if (r) C.glides.set(id, [r[1], r[2]]);
        if ((r = row(M.pairs, id))) C.pairShift.set(id, [r[1], r[2]]);
        if (M.shifted.includes(id)) C.shiftedByPair.add(id);
        if (room && (r = row(M.room, id))) {
          const o = (F && row(F.room, id)) || [id, 0, 0];
          room.set(id, { x: mix(r[1], o[1], w), y: mix(r[2], o[2], w), side: r[3] });
        }
      }
    },
  });
  const arg = { scale: 1, dt: 0, pairDt: 0 };
  const ease = (cut, still) => apart.update(list, arg.scale, arg.dt, cut, true, still ? 0 : arg.pairDt);
  return {
    ...apart,
    frame(play, lead, eyes, scale, dt) {
      if (apart.frame) apart.frame(play, lead, eyes);
      mem.frame(play, lead, eyes, scale, dt);
      if (mem.on && !C) C = apart.carried();
    },
    reset() { mem.lost(); apart.reset(); },
    update(men, scale, dt, cut, on = true, pairDt = dt) {
      if (!mem.on || !on) return apart.update(men, scale, dt, cut, on, pairDt);
      list = men;
      arg.scale = scale; arg.dt = dt; arg.pairDt = pairDt;
      mem.step(cut, ease);
      list = null;
    },
  };
}
