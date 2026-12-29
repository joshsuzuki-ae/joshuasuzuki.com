// The walk, backpedal and shuffle cycles and how each is shaped. Running is in params.mjs.
const PI = Math.PI;
export const CYCLES = [
  { name: "walk", src: "35_02", from: 40, to: 160, min: 60, max: 75, style: { duty: 0.6, lean: 7, stretch: 1.12, drop: -0.01, armGain: 1.5 } },
  { name: "walk_back", src: "Male2_B5", from: 60, to: 300, min: 55, max: 70, heading: PI, style: { bob: 0.6, duty: 0.5, lean: 28, drop: -0.14, stretch: 0.8, shift: 0.12, rate: 1.25, lift: 0.05, width: 0.13, arms: { amp: 20, bias: -22, elbow: 95, out: 0.32, inward: 0.1 } } },
  { name: "backpedal_slow", src: "Male2_C7", from: 40, to: 150, min: 36, max: 46, heading: PI, style: { bob: 0.6, duty: 0.44, lean: 31, drop: -0.15, rate: 1.0, stretch: 0.72, lift: 0.05, width: 0.13, arms: { amp: 28, bias: -22, elbow: 95, out: 0.28, inward: 0.15 } } },
  { name: "backpedal", src: "Male2_C7", from: 40, to: 150, min: 36, max: 46, heading: PI, style: { bob: 0.6, duty: 0.38, lean: 32, drop: -0.15, rate: 1.15, stretch: 0.95, lift: 0.06, width: 0.13, arms: { amp: 36, bias: -22, elbow: 95, out: 0.28, inward: 0.15 } } },
  { name: "shuffle_l", shuffle: { speed: 2.6, dur: 0.46, duty: 0.4, hip: 0.92, lift: 0.1, width: 0.36 } },
  { name: "shuffle_l_slow", shuffle: { speed: 1.2, dur: 0.62, duty: 0.58, hip: 0.96, lift: 0.08, width: 0.27 } },
];
