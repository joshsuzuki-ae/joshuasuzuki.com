// A plain stand-in for the body motion model (see shake.js).
import { clamp, ease } from "./track.js";

const WEIGHT = { line: 0.3, drop: 0.8, pocket: 0.35, scramble: 0.8, run: 1.2, watch: 0.2, down: 0, over: 0.3 };

export function createModel() {
  let gait = 0, w = 0, knock = 0, side = 1, kt = 9;
  return {
    reset() { gait = w = knock = 0; kt = 9; },
    step(i, out) {
      w += (clamp(i.speed / 6, 0, 1.2) * WEIGHT[i.phase] - w) * ease(i.dt, 6);
      gait += (i.speed / 1.6) * Math.PI * i.dt;
      for (const e of i.events) {
        if (e.kind === "tackle" || e.kind === "hit" || e.kind === "break" || e.kind === "evade") { knock = e.strength; kt = 0; side = e.from > 0 ? -1 : 1; }
        else if (e.kind === "plant" || e.kind === "snap") { knock = 0.2; kt = 0; }
      }
      kt += i.dt;
      const j = knock * Math.exp(-kt * 8) * Math.sin(kt * 28);
      out.up = Math.cos(2 * gait) * 0.03 * w;
      out.right = Math.sin(gait) * 0.015 * w;
      out.pitch = Math.cos(2 * gait + 0.8) * 0.008 * w - j * 0.05;
      out.roll = Math.sin(gait) * 0.012 * w + j * 0.04 * side;
      out.yaw = j * 0.03 * side;
    },
  };
}
