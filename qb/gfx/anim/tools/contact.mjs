// Checks the bundled contact in live play, on replay tapes and past their
// end, from the quarterback's eyes and with his limited vision, and that a
// failing slot is dropped.
//   HARNESS=<dir> node --no-warnings tools/contact.mjs [--n 12] [--from 0] [--to 12]
import { setup } from "./load.mjs";
import { loadContact } from "../bundled.js";
import { findTackle } from "../pairs/sim-adapter.js";
import { whoFalls } from "../../../js/gameday/motion.js";
import { visionFor, updateMemory, rememberAll, seen } from "../../../js/sim/vision.js";
import { KNOBS } from "../../../js/sim/knobs.js";
import { P, toWorld } from "../skeleton.js";

const T = await setup(), next = await loadContact();
const DT = 1 / 60, CM = 91.44, AFTER = 150;
const n = {}, worst = {}, fails = [];
const C = (k, v = 1) => (n[k] = (n[k] || 0) + v), W = (k, v) => (worst[k] = +Math.max(worst[k] || 0, v).toFixed(2));
const fail = (w) => { C("failures"); if (fails.length < 30) fails.push(w); };
const far = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

function look(core, d, where) {
  if (core.contactError) fail(`${where}: ${core.contactError}`);
  for (const m of d.men) {
    if (!m.fk.gp.every(Number.isFinite)) { fail(`bad pose ${where} ${m.id}`); continue; }
    const I = d.info.get(m.id);
    if (I.owned > 0) {
      C(`owned.${I.contact ? I.contact.kind : "none"}`);
      if (I.owned > 1 || !I.contact || I.contact.partner === undefined) fail(`info ${where} ${m.id}`);
      if (m.over && m.pass && m.pass.on && m.pass.w > 0.95 && m.owned > 0.5) C("overlayOnThrow");
    }
  }
}
const hips = (slot) => new Map([...slot.slots].filter(([, x]) => !x.edit && x.mix === 1).map(([id, x]) => [id, x.shown.p[1].slice()]));
// A takeover eases in again on playback, and is left out meanwhile.
function same(k, A, slot, where) {
  const B = hips(slot);
  for (const [id, a] of A) {
    C(k);
    if (!slot.slots.has(id)) fail(`${k} lost ${id} ${where}`);
    if (!B.has(id)) continue;
    W(`${k}Cm`, far(a, B.get(id)) * CM);
  }
}

const snaps = T.snaps.slice(+T.flag("--from", 0), +T.flag("--to", 1e9));
for (const s of snaps) {
  const sim = T.sim(s), slot = next(), core = T.core(s, { contact: slot }), tape = [], falls = [];
  let now = 0, st = null;
  for (let i = 0; i < s.frames + AFTER; i++) {
    st = sim.advance(); now += DT;
    const d = core.update({ state: st, now, cut: i === 0, ballScale: 1.5 });
    look(core, d, `${s.id}:${i}`);
    if (d.loose) {
      falls[Math.round(d.ctx.deadFor * 60)] = hips(slot);
      for (const [id, b] of slot.bodies) if ((b.kind === "tackle" || b.kind === "sack") && b.down && far([b.x, b.y, 0], d.info.get(id).root) > 0.05) fail(`body off ${s.id}:${i} ${id}`);
      if (slot.lying().length) C("lyingFrames");
    }
    if (st.phase !== "presnap" && (!tape.length || tape.at(-1).phase !== "dead")) tape.push({ phase: st.phase, at: hips(slot), p: [...st.offense, ...st.defense].map((p) => [p.x, p.y, p.facing, p.vx, p.vy, p.down > 0 ? p.down : 0]) });
  }
  const men = [...st.offense, ...st.defense], N = tape.length - 1, end = hips(slot);
  function taping(i, cut) {
    men.forEach((p, j) => ([p.x, p.y, p.facing, p.vx, p.vy, p.down] = tape[i].p[j]));
    now += DT;
    const d = core.update({ state: st, now, replay: true, cut, ballScale: 1.1, tape: { t: (i + 1) * DT, step: i, fraction: 0, phase: tape[i].phase } });
    look(core, d, `${s.id}@${i}`);
    same("tape", tape[i].at, slot, s.id);
  }
  for (let i = 0; i <= N; i++) taping(i, i === 0);
  // Past the end, the way the replay camera director does it, twice over.
  for (let r = 0; r < 2 && falls.length; r++) {
    if (r) for (let i = Math.max(0, N - 20); i <= N; i++) taping(i, i === Math.max(0, N - 20));
    const copy = { ...st, result: st.result && { ...st.result } };
    for (let k = 0; k < AFTER - 20; k++) {
      now += DT / 2;
      const d = core.update({ state: copy, now, replay: false, tape: null, ballScale: 1.1 });
      look(core, d, `${s.id}+${k}`);
      if (k % 2 === 0 && falls[k / 2]) same("aftermath", falls[k / 2], slot, s.id);
    }
  }
  if (falls.length) {
    const fallers = whoFalls(st);
    for (let k = 1; k < 60; k++) {
      now += DT;
      const d = core.update({ state: st, now, replay: true, cut: k === 1, fallers, deadFor: k / 60, tape: { t: (N + 1) * DT, step: N, fraction: 0, phase: "dead" } });
      look(core, d, `${s.id}*${k}`);
      if (falls[k]) same("pastTape", falls[k], slot, s.id);
    }
    now += DT;
    core.update({ state: st, now });
    same("back", end, slot, s.id);
  }

  // A replay opened before the whistle.
  {
    const sim1 = T.sim(s), a = T.core(s, { contact: next() });
    let t1 = 0;
    for (let q = sim1.advance(); q.phase === "presnap" || q.t < 1; q = sim1.advance()) a.update({ state: q, now: (t1 += DT) });
    const q = sim1.state;
    while (q.phase !== "dead") sim1.advance();
    a.update({ state: q, now: (t1 += DT), replay: true, cut: true, tape: { t: 40 * DT, step: 39, fraction: 0, phase: "live" } });
    a.update({ state: q, now: (t1 += DT), replay: true, tape: { t: (N + 1) * DT, step: N, fraction: 0, phase: "dead" } });
    const copy = { ...q, result: q.result && { ...q.result } };
    for (let k = 0; k < 3; k++) look(a, a.update({ state: copy, now: (t1 += DT) }), `${s.id}:early`);
    look(a, a.update({ state: q, now: (t1 += DT) }), `${s.id}:early-back`);
    C("earlyReplays");
  }

  // From the quarterback's eyes, beside a run without contact.
  {
    const sim2 = T.sim(s), a = T.core(s, { contact: next() }), b = T.core(s), tk = findTackle(st);
    for (let i = 0; i < s.frames + (tk && tk.a.id === st.qb.id ? 90 : 0); i++) {
      const q = sim2.advance(), f = { state: q, now: (i + 1) * DT, cut: i === 0, eyes: q.qb.id };
      const d = a.update(f), e = b.update(f);
      look(a, d, `${s.id}:eyes:${i}`);
      const I = d.info.get(q.qb.id), J = e.info.get(q.qb.id), m = d.men.find((x) => x.id === q.qb.id), o = e.men.find((x) => x.id === q.qb.id);
      if (I.owned || I.contact || (m && m.owned)) fail(`contact on the eye body ${s.id}:${i}`);
      const off = Math.max(far(I.eye, J.eye), far(I.hands[1], J.hands[1]), m && o ? far(toWorld(m.frame, P(m.fk, 20)), toWorld(o.frame, P(o.fk, 20))) : 0);
      W(`eyeBodyMoved.${q.phase === "dead" ? "after" : "play"}Cm`, off * CM);
      C("eyeFrames");
    }
  }
  // Men the quarterback cannot see are not drawn.
  {
    const sim3 = T.sim(s), a = T.core(s, { contact: next() }), mem = new Map();
    for (let i = 0; i < s.frames; i++) {
      const q = sim3.advance(), t = (i + 1) * DT;
      if (q.phase === "dead" || q.phase === "yac") break;
      if (q.phase === "presnap") { rememberAll(mem, q, t); continue; }
      const v = visionFor(q, KNOBS);
      v.angle += Math.sin(t * 1.3) * 1.2;
      updateMemory(mem, q, v, t);
      const d = a.update({ state: q, now: t, vision: { v, mem, now: t } });
      look(a, d, `${s.id}:vision:${i}`);
      for (const p of q.defense) if (seen(v, p.x, p.y) < 0.2) {
        C("hiddenFrames");
        if (a.contact && a.contact.slots.has(p.id)) C("hiddenWhileHeld");
        if (d.info.has(p.id) || d.men.some((m) => m.id === p.id)) fail(`hidden man drawn ${s.id}:${i} ${p.id}`);
      }
      C("ghostFrames", d.ghostList.length);
    }
  }
}

// A slot that throws or returns nonsense is dropped.
{
  const warn = console.warn; console.warn = () => {};
  const bad = [{ update() { throw new Error("x"); } }, { update: (v) => new Map(v.list.map((m) => [m.id, { pose: null, frame: {} }])) },
    { update: (v) => new Map(v.list.map((m) => [m.id, { local: { rot: m.base.q, pelvis: [NaN, 0, 0], x: 0, y: 0, yaw: 0 } }])) }];
  for (const contact of bad) {
    const s = T.snaps[0], sim = T.sim(s), core = T.core(s, { contact });
    let d; for (let i = 0; i < 3; i++) d = core.update({ state: sim.advance(), now: (i + 1) * DT });
    if (!core.contactError || core.contact || !d.men.every((m) => !m.owned && m.fk.gp.every(Number.isFinite))) fail("failing slot kept");
  }
  console.warn = warn;
}
console.log(JSON.stringify({ snaps: snaps.length, count: n, worst, fails }, null, 1));
process.exitCode = fails.length ? 1 : 0;
