// The moments the teach tape stops on and the marks it draws there, worked
// out from the tape. The flow (tapeBeats() in app/snap-flow.js) drops each
// beat as it passes and reads its marks off the live players, so the camera
// finds both for itself before the tape runs.
import { HZ, clamp } from "./replay-tape.js";

const KINDS = { "pre-snap": "look", confirm: "confirm", release: "release", "catch point": "catch" };
// The beat the HUD ends a tape with no throw on (closingBeat() in
// hud/result-tape-model.js), and the label of its mark.
const CLOSING = { sack: "sack", whistle: "QB" };
const closingOf = (title) => CLOSING[String(title || "").trim().toLowerCase()] || "";
export const kindOf = (title) => KINDS[String(title || "").trim().toLowerCase()] || "other";

// The frame the flow stops on for a beat at `t` (replayStep in snap-flow.js).
export const frameOf = (t) => Math.max(0, Math.ceil(t * HZ - 1e-6) - 1);

// `entry` is app.lastEntry, whose grade names the best read. `given` is
// what is left of app.replay.beats: its times win where it still has them.
// Returns [{ kind, i, t, marks: [{ x, y, label, who }] }] in tape order.
export function teachBeats(play, entry, given) {
  const s = play.s;
  const ti = s.throwInfo || null;
  const ball = s.ball || {};
  const list = [
    { kind: "look", at: 0.02 },
    { kind: "confirm", at: Math.max(0.3, s.confirmT || 0.4) },
  ];
  if (ti && Number.isFinite(ti.t)) {
    list.push({ kind: "release", at: ti.t });
    if (ball.T && ball.target && Number.isFinite(ball.target.x)) list.push({ kind: "catch", at: ti.t + ball.T });
  }
  if (Array.isArray(given)) {
    for (const b of given) {
      if (!b || !Number.isFinite(b.t)) continue;
      const kind = kindOf(b.title);
      const mine = kind !== "other" && list.find((m) => m.kind === kind);
      if (mine) mine.at = b.t;
      else if (!list.some((m) => Math.abs(m.at - b.t) < 0.05)) {
        const k = list.findIndex((m) => m.at > b.t);
        list.splice(k < 0 ? list.length : k, 0, { kind, at: b.t, closing: closingOf(b.title) });
      }
    }
  }
  const out = [];
  let prev = 0;
  for (const b of list) {
    const i = (prev = Math.max(prev, frameOf(b.at)));
    if (i > play.last) break;
    out.push({ kind: b.kind, i, t: i / HZ, marks: marksOf(play, b.kind, i, entry, b.closing) });
  }
  return out;
}

function marksOf(play, kind, i, entry, closing) {
  const s = play.s;
  const out = [];
  const on = (j, label) => out.push({ x: play.px(j, i), y: play.py(j, i), label, who: j });
  if (kind === "look") {
    const shown = s.shownShell === "2" ? ["FS", "SS"] : s.shownShell === "1" ? ["FS"] : [];
    for (let j = play.nO; j < play.n; j++) if (shown.includes(play.all[j].role)) on(j, "safety");
    for (const id of (s.protection && s.protection.free) || []) if (play.of(id) >= 0) on(play.of(id), "free");
  } else if (kind === "confirm") {
    for (let j = play.nO; j < play.n; j++) {
      const a = play.all[j].ai && play.all[j].ai.assign;
      const z = a && a.t === "zone" && s.zones && s.zones[a.zone];
      if (z && z.kind === "deep") on(j, "deep");
    }
  } else if (kind === "release") {
    const ti = s.throwInfo || {};
    const g = entry && entry.grade;
    const tgt = play.of(ti.targetId);
    const best = g && g.best ? play.of(g.best.second && g.best.second.id === ti.targetId ? ti.targetId : g.best.id) : -1;
    if (tgt >= 0) {
      on(tgt, "your throw");
      let near = -1;
      let nd = 99;
      for (let j = play.nO; j < play.n; j++) {
        const d = Math.hypot(play.px(j, i) - play.px(tgt, i), play.py(j, i) - play.py(tgt, i));
        if (!play.all[j].rush && d < nd) {
          nd = d;
          near = j;
        }
      }
      if (near >= 0) on(near, `${nd.toFixed(1)} yd`);
    }
    if (best >= 0 && best !== tgt) on(best, "the read");
  } else if (kind === "catch") {
    const at = (s.ball && s.ball.target) || play.land;
    if (at) out.push({ x: at.x, y: at.y, label: "ball", who: -1 });
  } else if (closing) {
    const r = (entry && entry.result) || s.result || {};
    const by = closing === "sack" ? (s.result && s.result.by) || r.by : null;
    const who = by && s.byId && s.byId[by] ? play.of(s.byId[by].id) : -1;
    on(who >= 0 ? who : play.qb, closing);
  }
  return out;
}

// Adds to the beat nearest frame `i` any mark the flow drew that was not
// foreseen. True when one was added.
export function learnMarks(play, beats, i, tele) {
  if (!Array.isArray(tele) || !tele.length) return false;
  let beat = null;
  for (const b of beats) if (Math.abs(b.i - i) <= 12 && (!beat || Math.abs(b.i - i) < Math.abs(beat.i - i))) beat = b;
  const f = clamp(Math.floor(i), 0, play.last);
  let added = false;
  for (const m of tele) {
    if (!m || !Number.isFinite(m.x) || !Number.isFinite(m.y)) continue;
    if (beat && beat.marks.some((o) => Math.hypot(o.x - m.x, o.y - m.y) < 1.2)) continue;
    if (!beat) {
      beat = { kind: "other", i: f, t: f / HZ, marks: [] };
      const k = beats.findIndex((b) => b.i > f);
      beats.splice(k < 0 ? beats.length : k, 0, beat);
    }
    let who = -1;
    for (let j = 0; j < play.n && who < 0; j++) if (Math.hypot(play.px(j, f) - m.x, play.py(j, f) - m.y) < 0.05) who = j;
    beat.marks.push({ x: m.x, y: m.y, label: String(m.label || ""), who });
    added = true;
  }
  return added;
}
