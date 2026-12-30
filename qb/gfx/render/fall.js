// Where recorded contact lays the men brought down in a finished play,
// for createReplay(). Ends the recording of that play, so ask only on
// the way into a replay. Returns null when nobody was brought down.
export function recordedFall(core, s, scale) {
  const slot = core && core.contact;
  if (!slot || !slot.recording || s.phase !== "dead") return null;
  const hz = 15, n = 42, paths = new Map();
  try {
    for (let i = 0; i <= n; i++) {
      slot.update({ state: s, live: s, dt: 0, scale, cut: !i, replay: true, deadFor: Math.max(0.02, i / hz), get: () => null });
      for (const [id, b] of slot.bodies || []) {
        if (!b || (b.kind !== "tackle" && b.kind !== "sack")) continue;
        let at = paths.get(id);
        const row = { x: b.x, y: b.y, down: b.down, pts: [b.head, b.pelvis, ...b.feet].map((p) => [p[0], p[1], p[2]]) };
        if (!at) {
          // Playback eases him in from his own pose: bridge that gap.
          const p = s.byId[id];
          at = Array.from({ length: i }, (_, j) => {
            const k = i ? j / i : 1, dx = (p.x - b.x) * (1 - k), dy = (p.y - b.y) * (1 - k);
            return { x: b.x + dx, y: b.y + dy, down: false, pts: row.pts.map((q) => [q[0] + dx, q[1] + dy, q[2]]) };
          });
          paths.set(id, at);
        }
        while (at.length <= i) at.push(row);
      }
    }
  } catch (err) {
    console.warn("[gfx] could not read the recorded fall:", err);
    return null;
  }
  if (!paths.size) return null;
  // Until the bodies have all but come to rest.
  let still = 0;
  for (const at of paths.values()) {
    while (at.length <= n) at.push(at[at.length - 1]);
    const end = at[n].pts;
    at.forEach((r, i) => { if (r.pts.some((p, j) => Math.hypot(p[0] - end[j][0], p[1] - end[j][1], p[2] - end[j][2]) > 0.25)) still = Math.max(still, (i + 1) / hz); });
  }
  return { hz, still, ids: [...paths.keys()], at: (id, t) => { const at = paths.get(id); return at ? at[Math.min(n, Math.max(0, Math.round(t * hz)))] : null; } };
}

// Bones of the skeleton contact is recorded on (anim/pairs/rig.js), read
// here without loading that code, which players load apart.
const BONES = 28, HEAD = 6, HIPS = 1, FEET = [14, 24];
function bodyOf(P) {
  if (!P.p || P.p.length !== BONES || typeof P.at !== "function") return null;
  const hips = P.p[HIPS];
  return { x: hips[0], y: hips[1], down: hips[2] < 0.55 * P.k, pts: [P.at(HEAD, [0, 0.06, 0.04]), hips, ...FEET.map((i) => P.p[i])].map((q) => [q[0], q[1], q[2]]) };
}

// The same reading taken straight off the recording, leaving whatever the
// contact slot is showing alone. `shown` is the frame the players were
// last animated for. A fall the recording stops short of `need` seconds
// is carried through only once that frame is a replay of this play, with
// `place(run)` putting the players where the whistle found them; until
// then, and when the whistle was never shown live, the answer is null.
// While the replay plays the fall out on its opening hold, `finish()`
// carries it through and says whether it could.
export function readFall(core, s, shown, { need = 1.6, place = (run) => run(), finish = null } = {}) {
  const slot = core && core.contact, rec = slot && slot.recording;
  if (!rec || typeof rec.at !== "function" || s.phase !== "dead") return null;
  if (!shown || !shown.play || shown.play.offense !== s.offense) return null;
  if (rec.deadAt === null || rec.deadAt === undefined || Math.abs(rec.deadAt - s.t) > 0.1) return null;
  try {
    if (rec.end < s.t + need && finish && core.drawn && core.drawn.pacedFall) {
      if (!shown.ctx || !place(finish)) return null;
    } else if (rec.end < s.t + need) {
      if (!shown.ctx || !shown.ctx.replay) return null;
      const view = { state: s, live: s, dt: 0, scale: rec.scale || 1, cut: true, replay: true, deadFor: 0.02, get: () => null };
      place(() => slot.update(view));
      // Playback picks up where it was.
      slot.update({ ...view, state: shown.play, live: (shown.frame && shown.frame.state) || s, deadFor: shown.ctx.deadFor || 0 });
    }
    const hz = 15, n = Math.ceil(need * hz), paths = new Map();
    for (let i = 0; i <= n; i++) {
      for (const [id, e] of rec.at(s.t + Math.max(0.02, i / hz))) {
        if (!e.pose || (e.kind !== "tackle" && e.kind !== "sack") || !s.byId[id]) continue;
        const row = bodyOf(e.pose);
        if (!row) return null;
        let at = paths.get(id);
        if (!at) paths.set(id, (at = Array.from({ length: i }, () => row)));
        while (at.length <= i) at.push(row);
      }
    }
    if (!paths.size) return null;
    let still = 0;
    for (const at of paths.values()) {
      while (at.length <= n) at.push(at[at.length - 1]);
      const end = at[n].pts;
      at.forEach((r, i) => { if (r.pts.some((p, j) => Math.hypot(p[0] - end[j][0], p[1] - end[j][1], p[2] - end[j][2]) > 0.25)) still = Math.max(still, (i + 1) / hz); });
    }
    return { hz, still, ids: [...paths.keys()], at: (id, t) => { const at = paths.get(id); return at ? at[Math.min(n, Math.max(0, Math.round(t * hz)))] : null; } };
  } catch (err) {
    console.warn("[gfx] could not read the recorded fall:", err);
    return null;
  }
}
