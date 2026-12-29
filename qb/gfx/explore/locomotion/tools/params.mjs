// Gait parameters for tools/author.mjs. v in yd/s, lengths in yards on the
// unscaled 2.06 yd (1.88 m) rig, angles in degrees. Sources: KINEMATICS.md.

const base = {
  front: 0.5, hip: 1.07, tilt: 0, hipRot: 8, chestRot: 10, obliquity: 3, sway: 0.012, ankle: 12, armBack: 1.15, armOut: 0.17, armIn: 0.22, armFollow: 0.8,
  toeOut: 4, tdKnee: 22, toKnee: 20, width: 0.07, recAt: 0.38, driveAt: 0.72
};

//   cad steps/s, tc ground contact s, front share of stance travel ahead of
//   the hip, hip mean pelvis height, bob peak-to-peak pelvis travel, trunk lean,
//   tilt forward lean of the leg line, tdKnee/toKnee flexion at touchdown and
//   toe-off, recThigh/recKnee at the deepest recovery, kneeDrive/driveKnee at
//   peak thigh lift.

// Fitted timing of fast running (C20 in KINEMATICS.md), given a speed in yd/s.
// Contact is 5% under that fit, between it and the C22 model, so this rig's
// stance stays near the published mid-stance knee flexion.
const quick = (v) => ({ v, cad: +(0.3 * v * 0.9144 + 1.78).toFixed(2), tc: +(0.95 * (0.23 - 0.013 * v * 0.9144)).toFixed(3) });
const fast = { tilt: 3, tdKnee: 22, toKnee: 15, armBack: 1.05, obliquity: 4, hipRot: 8, chestRot: 12, bob: 0.06, trunk: 8, toPitch: 58, elbow: 93, tdPitch: 8, minPitch: 4 };

// Steady forward running. The three slow rows extend the same trends.
export const RUN = [
  { v: 2.6, cad: 2.75, tc: 0.28, bob: 0.08, trunk: 6, recThigh: 20, recKnee: 82, kneeDrive: 38, driveKnee: 54, tdPitch: 0, minPitch: 0, toPitch: 40, armAmp: 24, armBias: -8, elbow: 92, elbowSwing: 8, hipRot: 5, chestRot: 8, sway: 0.02, width: 0.08 },
  { v: 3.8, cad: 2.9, tc: 0.235, bob: 0.078, trunk: 8, tilt: 1, recThigh: 18, recKnee: 98, kneeDrive: 45, driveKnee: 64, tdPitch: 2, minPitch: 0, toPitch: 42, armAmp: 31, armBias: -8, elbow: 93, elbowSwing: 10, hipRot: 6, chestRot: 9, sway: 0.018 },
  { v: 5.8, cad: 3.35, tc: 0.168, tilt: 2, bob: 0.066, trunk: 9, recThigh: 14, recKnee: 118, kneeDrive: 55, driveKnee: 80, tdPitch: 6, minPitch: 2, toPitch: 52, armAmp: 46, toKnee: 17, armBias: -6, elbow: 96, elbowSwing: 16 },
  { ...fast, ...quick(7.2), recThigh: 10, recKnee: 130, kneeDrive: 58, driveKnee: 98, armAmp: 56, armBias: -7, elbow: 93, elbowSwing: 22, width: 0.06 },
  { ...fast, ...quick(8.2), recThigh: 9, recKnee: 134, kneeDrive: 61, driveKnee: 100, armAmp: 59, armBias: -8, elbowSwing: 24, width: 0.055 },
  { ...fast, ...quick(9.2), recThigh: 8, recKnee: 137, kneeDrive: 64, driveKnee: 102, armAmp: 61, armBias: -8, elbowSwing: 26, width: 0.05 },
  { ...fast, ...quick(10.2), bob: 0.054, recThigh: 8, recKnee: 139, kneeDrive: 70, driveKnee: 103, armAmp: 62, armBias: -8, elbow: 94, elbowSwing: 27, width: 0.05 },
].map((r) => ({ ...base, ...r }));

// Accelerating: footfalls behind the hips, longer contact, more flexion on
// landing and a deeper lean. Thigh angles are measured in the tilted frame.
const drive = { cad: 4.3, bob: 0.045, toPitch: 60, tdKnee: 60, toKnee: 18, armAmp: 60, armBias: -8, elbow: 97, elbowSwing: 22, armFollow: 0.65, hipRot: 9, chestRot: 11, obliquity: 6, driveAt: 0.66, recAt: 0.34 };
export const DRIVE = [
  { v: 3.5, tc: 0.175, tilt: 20, trunk: 53, recThigh: 18, recKnee: 100, kneeDrive: 82, driveKnee: 95, tdPitch: 12, minPitch: 8, width: 0.1 },
  { v: 5.2, tc: 0.168, tilt: 21, trunk: 49, tdKnee: 58, recThigh: 16, recKnee: 108, kneeDrive: 82, driveKnee: 95, tdPitch: 12, minPitch: 7, width: 0.085 },
  { v: 6.8, tc: 0.14, tilt: 16, trunk: 40, tdKnee: 47, toKnee: 17, recThigh: 14, recKnee: 118, kneeDrive: 80, driveKnee: 95, tdPitch: 12, minPitch: 6, width: 0.07 },
  { v: 8.4, tc: 0.12, tilt: 10, trunk: 27, tdKnee: 36, toKnee: 16, recThigh: 12, recKnee: 128, kneeDrive: 76, driveKnee: 95, tdPitch: 12, minPitch: 5, width: 0.06, driveAt: 0.7 },
].map((r) => ({ ...base, ...drive, ...r }));

// Starts: the rear foot leaves `rear` s after the snap and the front foot
// `lead` s after it. `tc` and `gap` set the first steps.
export const STARTS = {
  start_wr: { from: "stance_receiver", acc: 7.5, top: 9.6, dur: 1.15, rear: 0.06, lead: 0.34, push: 0.2, stand: 0.3, fly: 0.04, tc: [0.17, 0.155, 0.14], gap: [0.225, 0.22, 0.22], rise: [8, 11] },
  start_ready: { from: "ready", acc: 7.5, top: 9, dur: 1.1, rear: 0.05, lead: 0.23, fly: 0.04, stand: 0.35, tc: [0.17, 0.155, 0.145], gap: [0.225, 0.22, 0.22], rise: [7.5, 10.5] },
  start_low: { from: "stance_lineman", acc: 7, top: 7.5, dur: 1.0, rear: 0.05, lead: 0.25, fly: 0.04, stand: 0.4, tc: [0.18, 0.165, 0.155], gap: [0.23, 0.225, 0.225], rise: [6.5, 9.5], leave: 0.32 },
};

// Cuts toward the left, planted on the right foot. `preturn` is how far the
// hips have turned when the plant foot lands, `lag` how far the chest trails.
const cut = { mid: 0.6, after: 0.8, penGap: 0.25, penTc: 0.15, fly: 0.06, wide: 0.2, ahead: 0, drop: 0.1, shift: 0.1, roll: 14, lag: 4, look: 20, brake: 0.45, recover: 0.6, penAhead: 0.06 };
export const CUTS = {
  cut45: { ...cut, angle: 45, vin: 9.2, vmin: 7, vout: 8.8, tc: 0.155, penTc: 0.13, penGap: 0.24, penAhead: 0.02, fly: 0.08, pre: 0.13, post: 0.18, preturn: 12, lag: 3, wide: 0.16, ahead: 0.04, drop: 0.09, roll: 14, brake: 0.35, recover: 0.5 },
  cut90: { ...cut, angle: 90, vin: 8.4, vmin: 4.9, vout: 7.4, tc: 0.21, penGap: 0.26, penTc: 0.15, pre: 0.13, post: 0.22, preturn: 34, lag: 4, wide: 0.06, ahead: 0.08, drop: 0.17, shift: 0.14, roll: 20, look: 25 },
  cut45_slow: { ...cut, angle: 45, vin: 6, vmin: 5, vout: 6.4, tc: 0.18, penTc: 0.155, penGap: 0.26, penAhead: 0.04, fly: 0.08, pre: 0.14, post: 0.2, preturn: 12, lag: 3, wide: 0.16, ahead: 0.06, drop: 0.1, roll: 13 },
  cut90_slow: { ...cut, angle: 90, vin: 5.2, vmin: 3.6, vout: 5.6, tc: 0.27, penGap: 0.3, penTc: 0.19, pre: 0.15, post: 0.22, preturn: 34, lag: 4, wide: 0.1, ahead: 0.09, drop: 0.16, shift: 0.14, roll: 18, look: 25 },
  cut135: { ...cut, angle: 135, vin: 7, vmin: 3.0, vout: 6.2, tc: 0.3, penGap: 0.28, penTc: 0.18, penAhead: 0.06, pre: 0.15, post: 0.25, preturn: 51, lag: 8, wide: 0.02, ahead: 0.18, drop: 0.2, shift: 0.14, roll: 16, look: 30, fly: 0.05, brake: 0.5, recover: 0.8 },
};
