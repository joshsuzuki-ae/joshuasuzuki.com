// The sounds of the menus.
import { MALLET, WARM, WOOD, air, tone } from "./synth-kit.js";

// Each cue: its length in seconds, its peak level (dBFS before the mix) and how
// soon it may sound again (ms).
export const RECIPES = {
  move: { len: 0.06, db: -27, gap: 45, draw: (o, r) => {
    tone(o, r, { f0: 1500, f1: 1250, tau: 0.007, partials: WOOD });
    air(o, r, { len: 0.012, f0: 3200, amp: 0.5, seed: 3 });
  } },
  select: { len: 0.14, db: -20, gap: 50, draw: (o, r) => {
    tone(o, r, { f0: 760, f1: 620, glide: 0.02, tau: 0.016, partials: MALLET });
    tone(o, r, { f0: 240, f1: 170, tau: 0.018, amp: 0.7 });
    air(o, r, { len: 0.016, f0: 2800, amp: 0.9, seed: 5 });
  } },
  start: { len: 0.7, db: -17, gap: 250, draw: (o, r) => {
    tone(o, r, { f0: 150, f1: 82, glide: 0.08, tau: 0.09, amp: 1, partials: WARM });
    tone(o, r, { f0: 392, tau: 0.05, amp: 0.5, partials: MALLET });
    tone(o, r, { at: 0.075, f0: 587.3, tau: 0.085, amp: 0.6, partials: MALLET });
    tone(o, r, { at: 0.075, f0: 293.7, tau: 0.08, amp: 0.4, partials: WARM });
    air(o, r, { len: 0.02, f0: 2600, amp: 0.8, seed: 7 });
    air(o, r, { at: 0.02, len: 0.22, f0: 700, f1: 2600, amp: 0.35, shape: "swell", seed: 8 });
  } },
  back: { len: 0.16, db: -22, gap: 60, draw: (o, r) => {
    tone(o, r, { f0: 620, f1: 400, glide: 0.05, tau: 0.02, partials: MALLET });
    tone(o, r, { f0: 200, f1: 150, tau: 0.018, amp: 0.6 });
    air(o, r, { len: 0.014, f0: 2000, amp: 0.6, seed: 9 });
  } },
  open: { len: 0.24, db: -22, gap: 120, draw: (o, r) => {
    air(o, r, { len: 0.16, f0: 500, f1: 2200, q: 1.4, amp: 1.6, shape: "swell", seed: 11 });
    tone(o, r, { at: 0.07, f0: 523.3, tau: 0.022, amp: 0.5, partials: MALLET, attack: 0.004 });
  } },
  close: { len: 0.22, db: -23, gap: 120, draw: (o, r) => {
    air(o, r, { len: 0.14, f0: 2000, f1: 480, q: 1.4, amp: 1.6, shape: "swell", seed: 12 });
    tone(o, r, { at: 0.06, f0: 392, tau: 0.02, amp: 0.5, partials: MALLET, attack: 0.004 });
  } },
  tab: { len: 0.16, db: -23, gap: 60, draw: (o, r) => {
    air(o, r, { len: 0.09, f0: 1200, f1: 3000, q: 1.6, amp: 1.4, shape: "swell", seed: 13 });
    tone(o, r, { at: 0.03, f0: 880, tau: 0.014, amp: 0.55, partials: WOOD });
  } },
  toggleOn: { len: 0.22, db: -21, gap: 80, draw: (o, r) => {
    tone(o, r, { f0: 523.3, tau: 0.016, amp: 0.8, partials: MALLET });
    tone(o, r, { at: 0.055, f0: 784, tau: 0.022, partials: MALLET });
    air(o, r, { len: 0.012, f0: 2600, amp: 0.5, seed: 14 });
  } },
  toggleOff: { len: 0.22, db: -22, gap: 80, draw: (o, r) => {
    tone(o, r, { f0: 698.5, tau: 0.016, amp: 0.8, partials: MALLET });
    tone(o, r, { at: 0.055, f0: 466.2, tau: 0.022, partials: MALLET });
    air(o, r, { len: 0.012, f0: 2200, amp: 0.5, seed: 15 });
  } },
  adjust: { len: 0.05, db: -27, gap: 55, draw: (o, r) => {
    tone(o, r, { f0: 1100, f1: 1000, tau: 0.006, partials: WOOD });
  } },
  error: { len: 0.3, db: -20, gap: 200, draw: (o, r) => {
    for (const at of [0, 0.1]) {
      tone(o, r, { at, f0: 196, f1: 175, tau: 0.025, partials: [[1, 1], [2, 0.5, 1.5], [3, 0.3, 2]] });
      air(o, r, { at, len: 0.02, f0: 900, amp: 0.6, seed: 16 });
    }
  } },
  notify: { len: 0.8, db: -23, gap: 400, draw: (o, r) => {
    tone(o, r, { f0: 659.3, tau: 0.11, attack: 0.008, partials: [[1, 1], [2, 0.15, 2], [3, 0.04, 3]] });
  } },
  arm: { len: 0.14, db: -22, gap: 100, draw: (o, r) => {
    tone(o, r, { f0: 700, f1: 1150, glide: 0.05, tau: 0.018, hold: 0.015, partials: MALLET });
  } },
  scrub: { len: 0.04, db: -30, gap: 70, draw: (o, r) => {
    tone(o, r, { f0: 1900, f1: 1700, tau: 0.004, partials: WOOD });
    air(o, r, { len: 0.01, f0: 3500, amp: 0.6, seed: 17 });
  } },
  // A row chosen in the playbook or situation list: a soft card flick.
  pick: { len: 0.16, db: -23, gap: 60, draw: (o, r) => {
    air(o, r, { len: 0.05, f0: 1800, f1: 3400, q: 1.3, amp: 1.3, shape: "swell", seed: 21 });
    tone(o, r, { at: 0.025, f0: 587.3, f1: 560, glide: 0.03, tau: 0.018, amp: 0.8, partials: MALLET });
    tone(o, r, { at: 0.025, f0: 260, f1: 200, tau: 0.016, amp: 0.45 });
  } },
  // A playbook taken up: pages riffle past and the book shuts on a rising pair.
  playbook: { len: 0.42, db: -20, gap: 200, draw: (o, r) => {
    for (let i = 0; i < 4; i++) air(o, r, { at: i * 0.022, len: 0.03, f0: 2200 + i * 350, f1: 3600, q: 1.1, amp: 0.7 + i * 0.12, shape: "swell", seed: 31 + i });
    tone(o, r, { at: 0.09, f0: 190, f1: 120, glide: 0.04, tau: 0.03, amp: 0.8 });
    tone(o, r, { at: 0.09, f0: 440, tau: 0.03, amp: 0.6, partials: MALLET });
    tone(o, r, { at: 0.15, f0: 659.3, tau: 0.04, amp: 0.7, partials: MALLET });
    tone(o, r, { at: 0.15, f0: 329.6, tau: 0.035, amp: 0.35, partials: WARM });
  } },
  // A situation begun: two ticks of a clock, then the push of "start" a step higher.
  situation: { len: 0.7, db: -17.5, gap: 250, draw: (o, r) => {
    tone(o, r, { f0: 1320, tau: 0.008, amp: 0.45, partials: WOOD });
    tone(o, r, { at: 0.07, f0: 1320, tau: 0.008, amp: 0.5, partials: WOOD });
    tone(o, r, { at: 0.14, f0: 165, f1: 98, glide: 0.08, tau: 0.08, amp: 1, partials: WARM });
    tone(o, r, { at: 0.14, f0: 440, tau: 0.05, amp: 0.5, partials: MALLET });
    tone(o, r, { at: 0.21, f0: 659.3, tau: 0.07, amp: 0.6, partials: MALLET });
    tone(o, r, { at: 0.21, f0: 329.6, tau: 0.07, amp: 0.4, partials: WARM });
    air(o, r, { at: 0.14, len: 0.02, f0: 2600, amp: 0.7, seed: 41 });
    air(o, r, { at: 0.15, len: 0.2, f0: 900, f1: 3000, amp: 0.3, shape: "swell", seed: 42 });
  } },
};
