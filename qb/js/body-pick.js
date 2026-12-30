// Which player's drawn body a click lands on. playerAt() in main.js asks
// here only when its own test, a spot of at most 26 px round each man's
// middle, finds nobody. In a large window a receiver is drawn taller than
// that spot reaches, so his shoulders, helmet and feet would miss.

// In yards of a true-size figure, measured on both 3D renderers.
//   tall  top of the helmet
//   lean  how far the helmet sits ahead of his feet, the way he faces
//   half  from the middle of his body to either side, arms included
//   over  slack above the helmet and below the feet
export const BODY = Object.freeze({ tall: 2.05, lean: 0.3, half: 0.55, over: 0.15 });

// How much larger than life the standard 3D renderer draws players
// (gameday/index.js, gameday/host.js).
export function standardScale(mode, w, h) {
  if (mode === "all22") return 1;
  return w / h < 1 ? 1.75 : w < 900 ? 1.3 : 1.14;
}

const reported = (st) => (st.stats && st.stats.figures > 0 ? st.stats.figures : 0);

// The scale the picture on screen draws players at. `look` is lookState()
// and `flat` the 2D renderer's scale. The new renderer reports its own,
// which holds through a resize until the next play. The standard one asks
// WebGL for the GPU's name each time it is asked, so it is asked once for
// each picture gameday/host.js puts beside the canvas. While the new one
// loads it names itself (gameday/gfx-switch.js) but reports no scale yet.
let asked = { host: null, next: false };
export function drawnScale(canvas, cam, w, h, flat, look) {
  const host = canvas.parentNode ? canvas.parentNode.querySelector(".gameday-view") : null;
  let st = null;
  if (!host || asked.host !== host) {
    st = look();
    if (st.name !== "gameday") return flat;
    asked = { host, next: reported(st) > 0 || (!!st.stats && st.stats.renderer === "new") };
  }
  if (!asked.next) return standardScale(cam.mode, w, h);
  return reported(st || look()) || 1;
}

// The player whose body covers screen point (x, y), the nearest body when
// several do, or null. project(x, y, z) gives { x, y, scale } or null.
export function bodyAt(x, y, players, filter, project, scale) {
  let best = null, near = Infinity;
  const tall = BODY.tall * scale;
  for (const p of players) {
    if (filter && !filter(p)) continue;
    const foot = project(p.x, p.y, 0);
    if (!foot) continue;
    const px = foot.scale * scale;
    if (Math.abs(x - foot.x) > 4 * px || Math.abs(y - foot.y) > 4 * px) continue;
    const lean = Number.isFinite(p.facing) ? BODY.lean * scale : 0;
    const face = lean ? p.facing : 0;
    const top = project(p.x + Math.cos(face) * lean, p.y + Math.sin(face) * lean, tall);
    if (!top) continue;
    const ux = top.x - foot.x, uy = top.y - foot.y;
    const len = Math.hypot(ux, uy) || 1;
    const along = ((x - foot.x) * ux + (y - foot.y) * uy) / len;
    const across = Math.abs((x - foot.x) * uy - (y - foot.y) * ux) / len;
    const past = along < 0 ? -along : Math.max(0, along - len);
    if ((across / (BODY.half * px)) ** 2 + (past / (BODY.over * px)) ** 2 > 1) continue;
    // Between two bodies equally near, the one whose middle is nearer.
    const d = Math.hypot(across, past) + 0.1 * Math.hypot(x - (foot.x + ux / 2), y - (foot.y + uy / 2));
    if (d < near) {
      near = d;
      best = p;
    }
  }
  return best;
}
