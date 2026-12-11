// When Gameday is used, and when it gives way to the 2D look. Plain logic,
// no DOM, so it can be tested on its own.

// The looks a player can choose. Auto is the game's own choice and the
// default: Gameday, with the 2D look taking over when this device can't run
// it smoothly.
export const LOOKS = { auto: "Gameday 3D (2D if it can't keep up)", gameday: "Gameday 3D, always", classic: "Classic 2D" };

// After an automatic fall back, Auto stays on 2D for this long before it
// tries 3D on this device again.
export const RETRY_MS = 14 * 24 * 3600 * 1000;

// setting: auto | gameday | classic. webgl: the browser has WebGL 2.
// hardware3d: it has it without a major performance caveat (a real GPU, not
// a software rasterizer). fellAt: when Auto last fell back here, or 0.
export function chooseLook({ setting = "auto", webgl = false, hardware3d = false, fellAt = 0, now = Date.now() } = {}) {
  if (setting === "classic") return { look: "classic", reason: "setting" };
  if (!webgl) return { look: "classic", reason: "This browser has no WebGL 2." };
  if (setting === "gameday") return { look: "gameday", strict: false, reason: "setting" };
  if (!hardware3d) return { look: "classic", reason: "No graphics hardware for 3D here." };
  if (fellAt && now - fellAt < RETRY_MS) return { look: "classic", reason: "3D did not run smoothly on this device." };
  return { look: "gameday", strict: true, reason: "auto" };
}

// A WebGL renderer name that means the CPU is drawing the picture.
export function isSoftwareRenderer(name) {
  return /swiftshader|llvmpipe|softpipe|software|basic render/i.test(String(name || ""));
}

const median = (list) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)];

// The lowest quality rung (scene.js lists them): half the pixels each way,
// no shadow maps, and the players drawn in code instead of the modeled
// character. The rung above it is the same picture with the modeled
// character, so the last thing a struggling device gives up before the 2D
// look is him.
export const BOTTOM = 4;

// Watches frame intervals while Gameday runs. The game's own scaler steps
// the quality down one rung at a time; this hurries it when frames are far
// off the pace: "lower" one rung, or "floor" straight to the lowest when the
// device is nowhere near. At the lowest rung (the players drawn in code),
// "fall" says it still misses, which is when Auto goes back to 2D. A verdict needs a second and a half of
// frames (four seconds for "fall"), so a device at 3 frames a second is
// judged as quickly as one at 30.
//
// The limits are for a screen that draws 60 or more frames a second. One
// that draws fewer (a phone saving power draws 30) can't show a frame in
// under its own interval, whatever the picture costs: setPace() gives that
// interval, and the limits stretch with it, so a slow screen isn't taken
// for a slow device.
export const PACE_60 = 1000 / 60;
export function createWatch({ bottom = BOTTOM, late = 28, slow = 40, hopeless = 110 } = {}) {
  let log = [];
  let cool = 0;
  let stretch = 1;
  // The newest frames covering at least `ms`, or the newest `max` of them.
  const recent = (ms, max, min) => {
    let sum = 0;
    let n = 0;
    while (n < log.length && n < max && sum < ms) sum += log[log.length - 1 - n++];
    return n >= max || (sum >= ms && n >= min) ? log.slice(-n) : null;
  };
  return {
    reset() {
      log = [];
      cool = 0;
    },
    // ms: the screen's frame interval with nothing heavy drawn, or 0 when
    // it isn't known.
    setPace(ms) {
      stretch = ms > 0 ? Math.min(3, Math.max(1, ms / PACE_60)) : 1;
    },
    // dtMs: time since the last frame; rung: the quality rung in effect.
    push(dtMs, rung) {
      // One very long gap is a tab coming back or a stall, not a frame rate.
      if (!(dtMs > 0) || dtMs > 1500) return "hold";
      if (cool > 0) {
        cool -= dtMs;
        return "hold";
      }
      log.push(dtMs);
      if (log.length > 120) log.shift();
      if (rung < bottom) {
        const w = recent(1500, 30, 5);
        const m = w ? median(w) : 0;
        if (m > slow * stretch) {
          log = [];
          cool = 800;
          return m > hopeless * stretch ? "floor" : "lower";
        }
        return "hold";
      }
      const w = recent(4000, 90, 10);
      if (w && w.filter((d) => d > late * stretch).length > w.length * 0.35) {
        log = [];
        return "fall";
      }
      return "hold";
    },
  };
}

// The screen's frame interval, from the intervals between frames while
// nothing heavy was being drawn (the start screen): their median, or 0 when
// there are too few to say.
export function screenPace(intervals) {
  const ok = intervals.filter((d) => d > 2 && d < 250);
  return ok.length >= 20 ? median(ok) : 0;
}

// Frame-rate summary for the readout: frames a second and the median and
// 95th-percentile frame time over the samples.
export function summarize(samples) {
  if (!samples.length) return { fps: 0, p50: 0, p95: 0 };
  const v = [...samples].sort((a, b) => a - b);
  const total = samples.reduce((a, b) => a + b, 0);
  return { fps: (samples.length / total) * 1000, p50: v[Math.floor(v.length / 2)], p95: v[Math.min(v.length - 1, Math.floor(v.length * 0.95))] };
}
