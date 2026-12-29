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

