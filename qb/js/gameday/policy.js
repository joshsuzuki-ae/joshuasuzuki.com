// When Gameday is used, and when it gives way to the 2D look. Plain logic,
// no DOM, so it can be tested on its own.

export const LOOKS = { auto: "Auto: 3D when it runs smoothly", gameday: "Gameday 3D", classic: "Classic 2D" };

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

// Watches frame intervals while Gameday runs. The game's own scaler steps
// the quality down one rung at a time; this hurries it when frames are far
// off the pace: "lower" one rung, or "floor" straight to the lowest when the
// device is nowhere near. At the lowest rung, "fall" says it still misses,
// which is when Auto goes back to 2D. A verdict needs a second and a half of
// frames (four seconds for "fall"), so a device at 3 frames a second is
// judged as quickly as one at 30.
export function createWatch({ bottom = 3, late = 28, slow = 40, hopeless = 110 } = {}) {
  let log = [];
  let cool = 0;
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
        if (m > slow) {
          log = [];
          cool = 800;
          return m > hopeless ? "floor" : "lower";
        }
        return "hold";
      }
      const w = recent(4000, 90, 10);
      if (w && w.filter((d) => d > late).length > w.length * 0.35) {
        log = [];
        return "fall";
      }
      return "hold";
    },
  };
}

// Frame-rate summary for the readout: frames a second and the median and
// 95th-percentile frame time over the samples.
export function summarize(samples) {
  if (!samples.length) return { fps: 0, p50: 0, p95: 0 };
  const v = [...samples].sort((a, b) => a - b);
  const total = samples.reduce((a, b) => a + b, 0);
  return { fps: (samples.length / total) * 1000, p50: v[Math.floor(v.length / 2)], p95: v[Math.min(v.length - 1, Math.floor(v.length * 0.95))] };
}
