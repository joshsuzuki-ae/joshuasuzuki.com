// The generated clip library and where its clips fit in the renderer's slots.
export const CLIPS_URL = new URL("./motion-gen.glb", import.meta.url);

// Renderer slot -> generated clip, for the clips judged better than stock.
export const SLOTS = {
  sprint: "gen_sprint",
  sprint_carry: "gen_sprint_carry",
  throw: "gen_throw",
};
// Every slot that has a generated counterpart, including the ones that
// only match or trail the stock clip.
export const ALL_SLOTS = {
  ...SLOTS,
  run: "gen_run",
  run_carry: "gen_run_carry",
  backpedal: "gen_backpedal",
  backpedal_hold: "gen_backpedal_hold",
  kick_slide: "gen_kick_slide",
};

// Merges generated clips into `clips` (the shape readGlb returns) and fills
// the chosen slots. Cuts, starts, falls and get-ups keep their own travel and
// have no slot in the renderer yet, so only slot-compatible clips belong here.
export async function withGenerated(clips, readGlb, slots = SLOTS) {
  const { clips: made } = await readGlb(CLIPS_URL.href);
  const out = { ...clips, ...made };
  for (const [slot, name] of Object.entries(slots)) {
    if (!made[name]) throw new Error(`motion-gen.glb has no clip ${name}`);
    out[slot] = { ...made[name], name: slot, generated: name };
  }
  return out;
}

const SIDE = { side: 1.4, dist: 4.6, z: 1.4 };
const CUT = { side: 2.6, z: 2.6, dist: 5.4, look: 0.9 };
const CUT_R = { ...CUT, side: -2.6 };
const QB = { build: "quarterback", side: -0.9, dist: 4.8 };
const OL = { build: "lineman", side: 1.1, dist: 4.8 };
const FLOOR = { side: 1.3, dist: 5.8, look: 0.7 };
const vs = (base, baseLabel, view) => ({ base, baseLabel, ...view });

// Preview settings, in the order the preview lists them.
export const VERSUS = {
  gen_sprint: vs("sprint", "CMU", SIDE),
  gen_run_long: vs("sprint", "CMU", SIDE),
  gen_run_fast: vs("run", "CMU", SIDE),
  gen_run: vs("run", "CMU", SIDE),
  gen_cut90_left: CUT, gen_cut90_right: CUT_R,
  gen_cut90_low_left: CUT, gen_cut90_low_right: CUT_R,
  gen_cut45_left: CUT, gen_cut45_right: CUT_R,
  gen_comeback_left: CUT, gen_comeback_right: CUT_R,
  gen_turnaround_left: CUT, gen_turnaround_right: CUT_R,
  gen_start_receiver: vs("start", "CMU", SIDE),
  gen_start_receiver_b: vs("start", "CMU", SIDE),
  gen_start_ready: vs("start", "CMU", SIDE),
  gen_start_lineman: { build: "lineman", ...SIDE },
  gen_start: vs("start", "CMU", SIDE),
  gen_backpedal: vs("backpedal", "ACCAD", SIDE),
  gen_backpedal_hold: vs("backpedal_hold", "ACCAD", { ...QB, side: 1 }),
  gen_run_carry: vs("run_carry", "CMU", { ...SIDE, side: -1 }),
  gen_sprint_carry: vs("sprint_carry", "CMU", { ...SIDE, side: -1 }),
  gen_throw: vs("throw", "Authored", QB),
  gen_throw_b: vs("throw", "Authored", QB),
  gen_dropback: { ...QB, side: 1.0 },
  gen_dropback_throw: QB,
  gen_kick_slide: vs("kick_slide", "Authored", OL),
  gen_pass_set: OL,
  gen_punch: OL,
  gen_drive: vs("block_drive", "Authored", OL),
  gen_tackled: FLOOR, gen_tackled_front: FLOOR, gen_tackled_back: FLOOR,
  gen_getup_front: FLOOR, gen_getup_back: FLOOR,
  gen_tackled_getup: FLOOR, gen_tackled_back_getup: FLOOR,
};
