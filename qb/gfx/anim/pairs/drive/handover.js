// What a replay is given of a block that ends while its men are still
// easing into it. Live play hands them back from the pose on screen. The
// pose kept for replays has to carry on from that same pose, or both men
// jump to where the exchange alone would have had them.
import { ramp } from "../math.js";
import { DRIVE, DT, drivenSpec } from "./read.js";

// `inn`: each man's handover in. `into`, `blendIn`: the parting laid over
// it and how long it lasts. Returns null where nothing is to be done.
export function driveCut(spec, inn, into, blendIn) {
  if (!DRIVE.cut.on || !drivenSpec(spec)) return null;
  let held = null;
  return {
    get on() { return !!held; },
    pose: (k) => held[k],
    // On the first step out, with the poses last shown.
    begin(prev) { if (inn[0].on || inn[1].on) held = prev.map((P) => P.twin()); },
    // Each step out, `n` steps into the exchange.
    step(now, n) {
      if (!held) return;
      for (let k = 0; k < 2; k++) inn[k].apply(held[k], now[k]);
      if (into && n * DT < blendIn) into.apply(held[0], held[1], 1 - ramp(n * DT, blendIn * 0.6, blendIn));
    },
  };
}
