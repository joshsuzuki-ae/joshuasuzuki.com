// The locomotion cycles of the blend space and how each is shaped.
const PI = Math.PI;
export const CYCLES = [
  { name: "walk", src: "35_02", from: 40, to: 160, min: 60, max: 75, style: { duty: 0.6, lean: 7, stretch: 1.12, drop: -0.01, armGain: 1.5 } },
  { name: "trot", src: "35_20", min: 40, max: 52, style: { duty: 0.42, lean: 10, stretch: 0.74, rate: 0.88, kick: 0.02, drop: -0.02, arms: { amp: 24, bias: -8, elbow: 85, mix: 0.85 } } },
  { name: "jog", src: "35_18", min: 40, max: 52, style: { duty: 0.37, lean: 12, stretch: 1.0, rate: 0.97, kick: 0.06, reach: 0.03, drive: 0.03, drop: -0.02, bob: 1.3, arms: { amp: 34, bias: -10, elbow: 90, mix: 0.85 } } },
  { name: "run", src: "Male1_C03", min: 34, max: 44, style: { duty: 0.27, lean: 16, stretch: 1.05, kick: 0.06, reach: 0.05, drive: 0.05, width: 0.07, drop: -0.02, arms: { amp: 46, bias: -14, elbow: 90, mix: 0.9 } } },
  { name: "run_fast", src: "102_10", half: true, min: 16, max: 22, style: { duty: 0.23, lean: 18, stretch: 1.12, rate: 1.08, kick: 0.06, reach: 0.07, drive: 0.08, width: 0.065, drop: -0.04, arms: { amp: 54, bias: -14, elbow: 90 } } },
  { name: "sprint", src: "102_10", half: true, min: 16, max: 22, style: { duty: 0.2, lean: 20, stretch: 1.26, rate: 1.17, kick: 0.08, reach: 0.08, drive: 0.17, drop: -0.05, width: 0.06, arms: { amp: 58, bias: -18, elbow: 86, out: 0.18 } } },
  { name: "drive", src: "127_08", min: 28, max: 40, style: { duty: 0.3, lean: 34, stretch: 1.0, shift: -0.12, drop: -0.05, drive: 0.08, width: 0.08, arms: { amp: 58, bias: -16, elbow: 90 } } },
  { name: "sprint_alt", src: "143_01", half: true, min: 13, max: 18, alt: true, style: { duty: 0.2, lean: 20, stretch: 1.2, rate: 0.9, kick: 0.16, reach: 0.12, drive: 0.18, drop: -0.03, width: 0.06, arms: { amp: 64, bias: -14, elbow: 90 } } },
  { name: "walk_back", src: "Male2_B5", from: 60, to: 300, min: 55, max: 70, heading: PI, style: { bob: 0.6, duty: 0.5, lean: 28, drop: -0.14, stretch: 0.8, shift: 0.12, rate: 1.25, lift: 0.05, width: 0.13, arms: { amp: 20, bias: -22, elbow: 95, out: 0.32, inward: 0.1 } } },
  { name: "backpedal_slow", src: "Male2_C7", from: 40, to: 150, min: 36, max: 46, heading: PI, style: { bob: 0.6, duty: 0.44, lean: 31, drop: -0.15, rate: 1.0, stretch: 0.72, lift: 0.05, width: 0.13, arms: { amp: 28, bias: -22, elbow: 95, out: 0.28, inward: 0.15 } } },
  { name: "backpedal", src: "Male2_C7", from: 40, to: 150, min: 36, max: 46, heading: PI, style: { bob: 0.6, duty: 0.38, lean: 32, drop: -0.15, rate: 1.15, stretch: 0.95, lift: 0.06, width: 0.13, arms: { amp: 36, bias: -22, elbow: 95, out: 0.28, inward: 0.15 } } },
  { name: "shuffle_l", shuffle: { speed: 2.6, dur: 0.46, duty: 0.4, hip: 0.92, lift: 0.1, width: 0.36 } },
  { name: "shuffle_l_slow", shuffle: { speed: 1.2, dur: 0.62, duty: 0.58, hip: 0.96, lift: 0.08, width: 0.27 } },
];
