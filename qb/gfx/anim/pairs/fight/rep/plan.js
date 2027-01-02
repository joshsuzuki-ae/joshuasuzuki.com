// How a rep of pass protection develops: which rush the defender brings,
// how the blocker meets it, and the exchanges the two fight through.

// The four rushes. lean, hip, wide, stag shape the rusher's stance;
// `give` is what the rush does to the blocker's lean. `half` is how far
// off the blocker's middle he works; `cant` and `blade` tilt and turn him.
export const RUSHES = {
  power: { name: "power", lean: 0.04, hip: -0.03, wide: 0.03, stag: 0.04, stride: 0.92, lift: 0.0, give: 0.02, half: 0.1, cant: 0.04, blade: 0.05 },
  speed: { name: "speed", lean: 0.02, hip: 0.0, wide: -0.01, stag: 0.08, stride: 1.05, lift: 0.02, give: 0.03, half: 0.12, cant: -0.06, blade: 0.12 },
  inside: { name: "inside", lean: -0.04, hip: 0.0, wide: 0.01, stag: 0.03, stride: 0.95, lift: 0.01, give: 0.02, half: 0.1, cant: 0.05, blade: 0.1 },
  swim: { name: "swim", lean: -0.05, hip: 0.02, wide: 0.0, stag: 0.03, stride: 1.0, lift: 0.01, give: 0.02, half: 0.12, cant: 0.06, blade: 0.14 },
};

// How a blocker carries himself.
export const BLOCKS = {
  anchor: { name: "anchor", lean: 0.03, hip: -0.03, wide: 0.05, stag: 0.0, stride: 1.02, flare: 0.65, cant: 0.0, blade: 0.04, shift: 0.9 },
  mirror: { name: "mirror", lean: -0.04, hip: 0.0, wide: 0.04, stag: -0.02, stride: 0.92, flare: 0.75, cant: 0.07, blade: 0.08, shift: 1.3 },
  punch: { name: "punch", lean: -0.06, hip: 0.02, wide: 0.02, stag: 0.03, stride: 0.97, flare: 0.6, cant: -0.04, blade: 0.14, shift: 1.1 },
  drive: { name: "drive", lean: 0.08, hip: -0.01, wide: 0.04, stag: 0.07, stride: 1.0, flare: 0.8, cant: 0.05, blade: 0.12, shift: 1.1 },
};
const NAMES = Object.keys(BLOCKS);

// How the two carry their heads. `chin` lifts the eyes of the blocker and
// the rusher, `beside` sets the helmets off each other sideways, `slip`
// leans each away from the other, `chest` holds the upper back up and
// `tall` raises the blocker's hips over the rusher's.
export const HEADS = {
  beside: { name: "beside", chin: [0.14, 0.1], beside: 0.12, slip: 0.12, chest: 0.08, tall: 0.01 },
  over: { name: "over", chin: [0.2, 0.02], beside: 0.1, slip: 0.1, chest: 0.1, tall: 0.03 },
  under: { name: "under", chin: [0.08, 0.16], beside: 0.11, slip: 0.1, chest: 0.06, tall: -0.03 },
  tucked: { name: "tucked", chin: [-0.06, -0.08], beside: 0.13, slip: 0.12, chest: 0.02, tall: 0.0 },
};
const HEAD_DEAL = ["beside", "over", "under", "beside", "tucked", "over", "under"];
const EDGE = ["speed", "power", "inside", "speed", "power", "swim", "speed", "power"];
const INNER = ["power", "swim", "power", "inside", "power", "swim", "power", "inside"];

// `deal` counts the pairs of one snap, so neighbours differ.
export function deal(R, edge, d, named) {
  const n = d ? d.n : Math.floor(R() * 32), o = d ? d.o : Math.floor(R() * 4096);
  const pool = edge ? EDGE : INNER;
  const rush = named || pool[((d && d.r != null ? d.r : n) + o) % pool.length];
  const block = NAMES[(n * 3 + (o >> 3)) % NAMES.length];
  const spread = (((n * 2 + (o >> 9)) % 5) - 2) / 2;
  const head = HEADS[HEAD_DEAL[(n * 3 + (o >> 1)) % HEAD_DEAL.length]];
  return { b: RUSHES[rush], a: BLOCKS[block], quiet: false, spread, head, n, o };
}

// ---- Exchanges.
// Each beat is the pose the pair is thrown into and holds until the next.
// Sideways channels count toward the side the rusher shows on.
//   off    yards the rusher's chest is further round to that side
//   sway   yards the pair is carried that way
//   surge  yards the pair moves toward the rusher's end (- gives ground)
//   open   extra room between the chests
//   stall  0..1, how much of the pair's travel is checked
//   per man [pitch, rise, turn, roll, nod]; turn and roll + toward that side
//   grip   per man [slide round, slide up, twist, elbow flare] for the hand
//          on that side; the other hand mirrors it
const B = (dur, by, off, sway, surge, open, stall, a, b, ga, gb) => ({ dur, by, off, sway, surge, open, stall, a, b, ga, gb });

// The rusher's attacks.
const ATTACK = {
  // Heaves up under the pads and walks him back.
  power: B(0.34, 1, 0.06, 0.06, -0.24, -0.05, 0, [-0.26, 0.1, 0.3, -0.24, 0.3], [0.16, 0.02, 0.3, 0.14, 0.1], [0.2, 0.1, 0.5, 0.8], [0.1, 0.1, -0.6, 0.3]),
  // Bursts round the edge, shoulder dipped.
  speed: B(0.32, 1, 0.2, 0.2, -0.16, -0.02, 0, [0.06, -0.04, 0.42, 0.26, 0], [0.12, -0.08, 0.3, -0.32, 0], [0.3, -0.06, 0.6, 0.7], [-0.1, 0.06, 0.6, 0.5]),
  // Plants and cuts back across the face.
  inside: B(0.32, 1, -0.24, -0.16, -0.1, -0.03, 0.3, [0.04, 0.02, -0.45, -0.28, 0.1], [0.1, -0.07, -0.5, -0.26, 0], [-0.25, 0.04, -0.7, 0.8], [0.3, -0.08, -0.7, 0.6]),
  // Clubs the near shoulder down and climbs over it.
  swim: B(0.34, 1, 0.16, 0.12, -0.12, -0.03, 0.2, [0.2, -0.1, 0.45, 0.32, -0.15], [-0.12, 0.09, 0.55, -0.22, 0.1], [0.1, -0.12, 0.7, 0.4], [0.15, 0.08, 0.7, 0.9]),
  // Drops under and rips up through.
  rip: B(0.3, 1, 0.18, 0.14, -0.14, -0.04, 0, [-0.14, 0.06, 0.4, -0.3, 0.2], [0.2, -0.11, 0.45, -0.34, 0], [0.2, 0.1, -0.6, 0.9], [0.0, 0.12, 0.8, 0.2]),
  // Rocks him one way with both hands.
  club: B(0.28, 1, 0.1, -0.14, -0.12, -0.04, 0.2, [-0.08, 0.04, -0.4, -0.32, 0.15], [0.08, 0.0, -0.45, 0.24, 0], [-0.3, 0.06, 0.8, 0.9], [0.35, 0.06, -0.8, 0.7]),
};
// The blocker's answers.
const ANSWER = {
  // Sinks, stops the rush and stands him up.
  anchor: B(0.34, 0, -0.06, -0.04, 0.06, -0.04, 1, [0.2, -0.1, -0.2, 0.12, 0], [-0.28, 0.1, -0.25, -0.16, 0.3], [-0.15, 0.1, -0.6, 0.2], [0.25, -0.06, 0.5, 0.8]),
  // Slides across and gets back in front.
  mirror: B(0.32, 0, -0.2, 0.2, 0.0, -0.02, 0.5, [0.08, -0.05, -0.35, -0.26, 0], [-0.12, 0.05, -0.35, 0.26, 0.1], [-0.25, 0.06, -0.7, 0.5], [0.2, -0.08, 0.5, 0.6]),
  // Wrenches him back across by the pads.
  punch: B(0.3, 0, -0.22, -0.18, 0.04, -0.03, 0.7, [0.1, -0.03, -0.5, -0.3, 0.05], [-0.16, 0.04, -0.5, -0.3, 0.2], [-0.35, -0.08, -0.9, 1.0], [0.3, 0.08, 0.7, 0.7]),
  // Drives him back and round.
  drive: B(0.34, 0, -0.14, -0.1, 0.18, -0.05, 0.8, [0.22, -0.06, -0.35, 0.2, 0], [-0.24, 0.06, -0.4, 0.26, 0.2], [-0.2, 0.1, 0.7, 0.3], [0.3, 0.0, -0.6, 0.9]),
  // Snaps his head down.
  snatch: B(0.3, 0, -0.1, 0.12, -0.04, 0.02, 0.4, [-0.06, 0.04, 0.3, 0.24, 0.1], [0.26, -0.1, 0.35, 0.3, -0.3], [0.2, -0.12, 0.8, 0.8], [-0.1, -0.1, -0.6, 0.5]),
};
for (const [n, b] of Object.entries({ ...ATTACK, ...ANSWER })) b.name = n;
export const BEATS = { ...ATTACK, ...ANSWER };

export const NEXT = { power: ["club", "rip", "power", "inside"], speed: ["rip", "inside", "speed", "club"], inside: ["rip", "club", "power", "swim"], swim: ["rip", "club", "inside", "power"] };
const ANSWERS = ["anchor", "mirror", "punch", "drive", "snatch"];

// Picks the next beat. `n` counts beats from the first.
export function nextBeat(R, n, rush, block, last, lastAtk, lastAns) {
  if (n === 0) return ATTACK[rush] || ATTACK.power;
  if (last && last.by === 1) {
    if (n === 1) return ANSWER[block];
    const pool = ANSWERS.filter((x) => x !== lastAns);
    // After a cut inside he slides back across.
    return ANSWER[last.name === "inside" && R() < 0.6 ? "snatch" : pool[Math.floor(R() * pool.length)]];
  }
  const pool = NEXT[rush].filter((x) => x !== lastAtk);
  return ATTACK[pool[Math.floor(R() * pool.length)]];
}
