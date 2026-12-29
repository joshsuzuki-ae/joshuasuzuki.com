// Records library clips side by side for capture/shot.mjs, without the runtime.
//   OUT=/tmp/loc node tools/preview.mjs <name> <panels> <scenes> [options]
// panels: "other.bin==Before;.==After" ("." is the built-in library)
// scenes: comma-separated; each lists one clip per panel as "a|b" (one name
// serves all). "@0.8" turns the camera and "#Caption" labels the scene.
// Options: --rate 0.5 (playback speed), --loops 3, --w --h --dist --model,
// --sheet 5 (one still image: a row per panel, poses across the stride or
// around the move).
import fs from "node:fs";
import { here } from "./common.mjs";
import { parseLibrary, sample, channel, dutyOf, syncTime, clipSpeed } from "../library.js";
import { makePose } from "../rig.js";
import { measureCycle } from "./kinematics.mjs";
import { readLibrary } from "./systems.mjs";

const OUT = process.env.OUT || "/tmp/loc";
const args = process.argv.slice(2), flag = (k, d) => { const i = args.indexOf(k); return i < 0 ? d : +args.splice(i, 2)[1]; };
const rate = flag("--rate", 1), loops = flag("--loops", 2), sheet = flag("--sheet", 0);
const W = flag("--w", sheet ? 300 : 520), H = flag("--h", sheet ? 340 : 520), dist = flag("--dist", 5.6);
const mi = args.indexOf("--model"), model = mi < 0 ? "receiver" : args.splice(mi, 2)[1];
const [name, panels, scenes] = args;
const panel = (lib, label) => ({ lib, label, data: [], cams: [], notes: [] });
const P = panels.split(";").map((s) => { const [lib, label] = s.split("=="); return panel(readLibrary(lib === "." ? here("../assets/locomotion.bin") : lib, parseLibrary), label); });
const caption = [], pose = makePose(), cells = [];

// World x runs along the take's forward axis, y to its left.
function put(p, c, at, off, still) {
  sample(p.lib, c, at, pose);
  const x = still ? 0 : c.loop ? c.speed * at : channel(p.lib, c, at, 6), y = still || c.loop ? 0 : channel(p.lib, c, at, 5), h = c.loop ? 0 : channel(p.lib, c, at, 7);
  p.data.push(x, y, h, 1, ...pose.p, ...pose.q);
  const view = -Math.PI / 2 + off + (c.loop ? 0 : channel(p.lib, c, c.dur, 7) * 0.5);
  p.cams.push([x + Math.cos(view) * dist, y + Math.sin(view) * dist, c.type === "cut" ? 2.4 : 1.3, x, y, 1.02, 30, 5]);
}

for (const scene of scenes.split(",")) {
  const [rest, cap = ""] = scene.split("#"), [list, o = 0] = rest.split("@"), off = +o, names = list.split("|");
  const clips = P.map((p, i) => { const n = names[i] ?? names[0], c = p.lib.byName[n]; if (!c) throw new Error(`no clip ${n}`); return c; });
  if (sheet) {
    clips.forEach((c, i) => {
      const t0 = c.type === "start" ? 0 : Math.max(0, (c.mid ?? 0.5) - 0.25);
      for (let f = 0; f < sheet; f++) {
        const u = f / sheet, at = c.loop ? syncTime(c, u * 0.5 + 0.02, dutyOf(c), 0) : t0 + (f / (sheet - 1)) * Math.min(c.type === "start" ? 0.9 : 0.7, c.dur - t0);
        const cell = panel(P[i].lib, f ? "" : P[i].label || cap || c.name);
        put(cell, c, at, off, true); cells.push(cell);
      }
    });
    continue;
  }
  const loop = clips[0].loop;
  const info = clips.map((c, i) => { const m = loop && Math.abs(c.dir || 0) < 0.1 && measureCycle(P[i].lib, c); return m ? `${m.speed.toFixed(1)} yd/s  ${m.cad.toFixed(1)} steps/s` : c.name; });
  // Side-by-side cycles keep their own cadence.
  const len = Math.max(...clips.map((c) => (loop ? c.dur * loops : c.dur))), n = Math.round((len / rate) * 60);
  for (let f = 0; f < n; f++) {
    clips.forEach((c, i) => {
      const t = (f / 60) * rate, at = c.loop ? t : Math.min(t, c.dur);
      put(P[i], c, at, off);
      P[i].notes.push(loop ? info[i] : `${info[i]}  ${clipSpeed(P[i].lib, c, at).toFixed(1)} yd/s`);
    });
    caption.push(cap && cap + (rate < 1 ? `  ·  ${rate}× speed` : ""));
  }
}
fs.mkdirSync(OUT, { recursive: true });
const out = (sheet ? cells : P).map((p, i) => {
  fs.writeFileSync(`${OUT}/${name}${i}.bin`, new Float32Array(p.data));
  return { file: `${name}${i}.bin`, actors: [{ model }], label: p.label, cams: p.cams, notes: sheet ? null : p.notes };
});
fs.writeFileSync(`${OUT}/${name}.json`, JSON.stringify({ w: W, h: H, count: sheet ? 1 : caption.length, cols: sheet || out.length, panels: out, caption, font: sheet ? 17 : 22 }));
