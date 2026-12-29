// Draws recorded poses (see ../film.mjs) side by side for capture.
import { createStage } from "../../stage.js";
import { createBody, loadModel, KITS } from "../../character.js";
const q = new URLSearchParams(location.search), DATA = q.get("d") || "/loc/";
const spec = await (await fetch(DATA + q.get("s"))).json();
const W = spec.w || 640, H = spec.h || 480;
const cv = document.getElementById("c"), out = document.getElementById("o");
const st = createStage(cv, { width: W, height: H });
const models = {};
const F = 7 + 112;
const panels = [];
for (const p of spec.panels) {
  const data = new Float32Array(await (await fetch(DATA + p.file)).arrayBuffer());
  const bodies = [];
  for (const a of p.actors) {
    const m = a.model || "receiver";
    models[m] ||= await loadModel(m);
    const b = createBody(models[m], { kit: KITS[a.kit || "O"], lod: a.lod ?? 1 });
    st.scene.add(b.root); b.root.visible = false; bodies.push(b);
  }
  panels.push({ ...p, data, bodies });
}
const cols = spec.cols || panels.length, rows = Math.ceil(panels.length / cols);
out.width = W * cols; out.height = H * rows;
const g = out.getContext("2d");
window.frame = (i, n) => {
  panels.forEach((p, k) => {
    const fi = p.fixed !== undefined ? p.fixed : i;
    const N = p.bodies.length;
    p.bodies.forEach((b, j) => {
      const o = (fi * N + j) * F, d = p.data;
      b.apply({ x: d[o], y: d[o + 1], heading: d[o + 2], scale: d[o + 3], pose: { p: d.subarray(o + 4, o + 7), q: d.subarray(o + 7, o + F) } });
      b.root.visible = d[o + 3] > 0;
    });
    const c = p.cams[Math.min(fi, p.cams.length - 1)];
    st.look(c.slice(0, 3), c.slice(3, 6), c[6] || 35, c[7] || 6);
    st.render();
    p.bodies.forEach((b) => (b.root.visible = false));
    const x = (k % cols) * W, y = Math.floor(k / cols) * H;
    g.drawImage(cv, x, y);
    if (p.label) {
      g.font = `600 ${spec.font || 22}px sans-serif`;
      const w = g.measureText(p.label).width;
      g.fillStyle = "rgba(0,0,0,0.6)"; g.fillRect(x + 8, y + 8, w + 20, (spec.font || 22) + 14);
      g.fillStyle = "#fff"; g.fillText(p.label, x + 18, y + 12 + (spec.font || 22));
    }
    if (p.notes && p.notes[fi]) { g.font = "500 16px sans-serif"; g.fillStyle = "rgba(0,0,0,0.55)"; g.fillRect(x + 8, y + 50, g.measureText(p.notes[fi]).width + 16, 26); g.fillStyle = "#ffe08a"; g.fillText(p.notes[fi], x + 16, y + 69); }
    g.fillStyle = "#111"; g.fillRect(x, y, 2, H);
  });
  const cap = Array.isArray(spec.caption) ? spec.caption[i] : spec.caption;
  if (cap) { g.font = "500 20px sans-serif"; const w = g.measureText(cap).width; g.fillStyle = "rgba(0,0,0,0.6)"; g.fillRect(out.width / 2 - w / 2 - 12, out.height - 40, w + 24, 32); g.fillStyle = "#fff"; g.fillText(cap, out.width / 2 - w / 2, out.height - 17); }
  return out.toDataURL("image/jpeg", 0.92);
};
window.count = spec.count;
window.ready = true;
