// The sounds of the game's transitions and of its end.
import { WARM, air, tone } from "./synth-kit.js";

// The game's own transitions and the end of a game.
const chord = (o, r, notes, { step = 0.11, tau = 0.32, amp = 0.5 } = {}) =>
  notes.forEach((f, i) => tone(o, r, { at: i * step, f0: f, tau, amp, attack: 0.012, partials: WARM }));
export const STINGERS = {
  "slow.in": { len: 0.7, db: -13, draw: (o, r) => {
    tone(o, r, { f0: 220, f1: 55, glide: 0.35, tau: 0.14, attack: 0.01, partials: WARM });
    air(o, r, { len: 0.4, f0: 2400, f1: 300, q: 1.1, amp: 0.9, shape: "swell", seed: 31 });
  } },
  "slow.out": { len: 0.45, db: -16, draw: (o, r) => {
    tone(o, r, { f0: 70, f1: 160, glide: 0.18, tau: 0.07, attack: 0.02, amp: 0.7, partials: WARM });
    air(o, r, { len: 0.28, f0: 350, f1: 2600, q: 1.1, amp: 1, shape: "swell", seed: 32 });
  } },
  "replay.in": { len: 0.6, db: -19, draw: (o, r) => {
    air(o, r, { len: 0.5, f0: 400, f1: 1800, q: 0.9, amp: 1, shape: "swell", seed: 33 });
    air(o, r, { at: 0.12, len: 0.4, f0: 1600, f1: 500, q: 0.9, amp: 0.6, shape: "swell", seed: 34 });
  } },
  "end.good": { len: 3, db: -8, draw: (o, r) => {
    tone(o, r, { f0: 130, f1: 65.4, glide: 0.12, tau: 0.3, amp: 0.9, partials: WARM });
    chord(o, r, [261.6, 392, 523.3, 659.3], { step: 0.1, tau: 0.36 });
    air(o, r, { len: 0.5, f0: 600, f1: 3200, amp: 0.4, shape: "swell", seed: 21 });
  } },
  "end.even": { len: 2.6, db: -10, draw: (o, r) => {
    tone(o, r, { f0: 130, f1: 98, glide: 0.1, tau: 0.25, amp: 0.7, partials: WARM });
    chord(o, r, [293.7, 392, 440], { step: 0.13, tau: 0.3 });
  } },
  "end.bad": { len: 2.6, db: -10, draw: (o, r) => {
    tone(o, r, { f0: 110, f1: 73.4, glide: 0.15, tau: 0.3, amp: 0.8, partials: WARM });
    chord(o, r, [392, 311.1, 261.6], { step: 0.17, tau: 0.3 });
  } },
};
