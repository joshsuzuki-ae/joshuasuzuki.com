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

// The finished looks of the new renderer (qb/gfx/render/), by a theme's
// `time` and `weather`. Each value names a look in that renderer's own
// table. A game whose time and weather are not here keeps today's renderer.
export const GFX_LOOKS = {
  "day/clear": "midday",
  "day/wind": "day-wind",
  "day/rain": "day-rain",
  "day/snow": "day-snow",
  "dusk/clear": "afternoon",
  "dusk/wind": "dusk-wind",
  "dusk/rain": "dusk-rain",
  "dusk/snow": "dusk-snow",
  "night/clear": "night",
  "night/wind": "night-wind",
  "night/rain": "night-rain",
  "night/snow": "night-snow",
};

// The new renderer's look for a theme, or null.
export function gfxLook(theme, looks = GFX_LOOKS) {
  if (!theme) return null;
  const key = `${theme.time}/${theme.weather || "clear"}`;
  return Object.hasOwn(looks, key) ? looks[key] : null;
}

// Whether ?gfx= asks for the new renderer at all.
export const gfxAsked = (flag) => flag === "new" || flag === "force";

export const GFX_MIN_SIDE = 600; // CSS pixels on the window's shorter side
export const GFX_LOW_MEMORY = 4; // GB, as navigator.deviceMemory gives it

// Which 3D renderer draws one game: "new" or "current", with a reason and,
// for "new", the look's name. Ask once per game.
//   flag        the page's ?gfx= value: "new", "force" (skips the rules
//               about the device) or anything else
//   theme       from resolveTheme()
//   quality     the game's quality setting
//   side        the window's shorter side in CSS pixels
//   memory      navigator.deviceMemory, undefined where not given
//   webgl, hardware3d   as for chooseLook()
//   halfFloat   the GPU can draw into half-float targets
//   fellAt      when the new renderer last proved too slow here, or 0
export function chooseRenderer({ flag = null, theme = null, quality = "auto", side = Infinity, memory, webgl = true, hardware3d = true, halfFloat = true, fellAt = 0, now = Date.now(), looks = GFX_LOOKS } = {}) {
  const current = (reason) => ({ renderer: "current", look: null, reason });
  if (flag === "old") return current("off");
  if (!gfxAsked(flag)) return current("no-flag");
  const look = gfxLook(theme, looks);
  if (!look) return current("no-look");
  if (!webgl) return current("no-webgl");
  if (flag === "force") return { renderer: "new", look, reason: "forced" };
  if (quality === "low") return current("quality-low");
  if (!hardware3d) return current("software");
  if (side < GFX_MIN_SIDE) return current("small-screen");
  if (memory > 0 && memory <= GFX_LOW_MEMORY) return current("low-memory");
  if (!halfFloat) return current("no-half-float");
  if (fellAt && now - fellAt < RETRY_MS) return current("too-slow-before");
  return { renderer: "new", look, reason: "flag" };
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
// "fall" says it still misses, which is when Auto goes back to 2D. After a
// transient hitch has passed and frames hold smoothly below `fast` for
// `raiseMs`, "raise" climbs one rung back up; if the raised rung misses
// during `probationMs`, the watch steps back down and locks its ceiling
// there so a borderline device never flaps. A verdict needs a second and a
// half of frames (four seconds for "fall"), so a device at 3 frames a second
// is judged as quickly as one at 30.
//
// The limits are for a screen that draws 60 or more frames a second. One
// that draws fewer (a phone saving power draws 30) can't show a frame in
// under its own interval, whatever the picture costs: setPace() gives that
// interval, and the limits stretch with it, so a slow screen isn't taken
// for a slow device.
export const PACE_60 = 1000 / 60;
const stretchOf = (ms) => (ms > 0 ? Math.min(3, Math.max(1, ms / PACE_60)) : 1);
export function createWatch({ bottom = BOTTOM, late = 28, slow = 40, hopeless = 110, fast = 20, raiseMs = 4500, probationMs = 4500 } = {}) {
  let log = [];
  let cool = 0;
  let stretch = 1;
  let dropped = 0;
  let ceiling = 0;
  let raisedFrom = 0;
  let probation = 0;
  let cleanMs = 0;
  let cleanN = 0;
  let cleanMiss = 0;
  let backoff = 1;
  const resetClean = () => {
    cleanMs = 0;
    cleanN = 0;
    cleanMiss = 0;
  };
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
      dropped = 0;
      ceiling = 0;
      raisedFrom = 0;
      probation = 0;
      backoff = 1;
      resetClean();
    },
    // ms: the screen's frame interval with nothing heavy drawn, or 0 when
    // it isn't known.
    setPace(ms) {
      stretch = stretchOf(ms);
    },
    // dtMs: time since the last frame; rung: the quality rung in effect.
    // opts.canRaise: whether the caller still has boost > 0 to give back.
    // opts.live: optional, whether a play is running. When given, only time
    // in play counts toward a raise and its probation, since frames between
    // plays are cheaper; the raise waits for the play to end, and longer
    // after each one that didn't hold.
    push(dtMs, rung, opts) {
      // One very long gap is a tab coming back or a stall, not a frame rate.
      if (!(dtMs > 0) || dtMs > 1500) return "hold";
      if (cool > 0) {
        cool -= dtMs;
        return "hold";
      }
      log.push(dtMs);
      if (log.length > 120) log.shift();
      const live = opts && typeof opts.live === "boolean" ? opts.live : null;
      const credit = live === false ? 0 : dtMs;
      const inProbation = probation > 0;
      if (inProbation) {
        probation -= credit;
        if (probation <= 0) {
          probation = 0;
          raisedFrom = 0;
        }
      }
      const canRaise = opts && typeof opts === "object" && "canRaise" in opts ? !!opts.canRaise : dropped > 0;

      if (rung < bottom) {
        const w = recent(1500, 30, 5);
        const m = w ? median(w) : 0;
        const limit = (inProbation ? late : slow) * stretch;
        if (m > limit) {
          log = [];
          cool = 800;
          resetClean();
          if (live !== null) backoff = Math.min(8, backoff * 2);
          if (inProbation) {
            ceiling = Math.max(ceiling, raisedFrom);
            probation = 0;
            raisedFrom = 0;
          }
          if (m > hopeless * stretch) {
            dropped = bottom;
            return "floor";
          }
          dropped = Math.min(bottom, dropped + 1);
          return "lower";
        }
      } else {
        const w = recent(4000, 90, 10);
        if (w && w.filter((d) => d > late * stretch).length > w.length * 0.35) {
          log = [];
          resetClean();
          return "fall";
        }
      }

      if (canRaise && rung > ceiling) {
        if (dtMs > late * stretch) {
          resetClean();
        } else {
          const need = live === null ? raiseMs : raiseMs * 2 * backoff;
          if (credit > 0) {
            cleanMs += credit;
            cleanN += 1;
          }
          if (dtMs > fast * stretch) {
            cleanMiss += 1;
            if (cleanMiss > Math.max(4, cleanN * 0.12)) resetClean();
          }
          if (probation <= 0 && cleanMs >= (live ? need * 2 : need) && cleanN >= 30) {
            if (cleanMiss <= cleanN * 0.05) {
              log = [];
              cool = 1000;
              resetClean();
              dropped = Math.max(0, dropped - 1);
              raisedFrom = rung;
              probation = live === null ? probationMs : probationMs * 3;
              return "raise";
            }
            resetClean();
          }
        }
      } else {
        resetClean();
      }
      return "hold";
    },
  };
}

// The game's own scaler: one step down when frames keep running long, one
// back up when there is headroom. `late` stretches with the screen's pace
// as the watch's limits do; a pace of null means it is still being timed.
// push() returns the step to draw at. `live` (optional) says whether a play
// is running: then only time in play earns a step up, which is taken
// between plays and after a longer wait each time one fails.
const SCALER = { calm: 9000, probation: 15000, most: 120000 };
export function createScaler({ steps = 4, start = 0, late = 21 } = {}) {
  let log = [];
  let level = start;
  let best = 0;
  let settleUntil = 0;
  let raisedAt = -1e9;
  let calm = 0;
  let wait = SCALER.calm;
  let played = Infinity;
  return {
    push(dtMs, now, pace = 0, live = null) {
      if (pace === null || dtMs > 250 || now < settleUntil) return level;
      log.push(dtMs);
      if (log.length > 180) log.shift();
      const limit = late * stretchOf(pace);
      const missed = (list) => list.filter((d) => d > limit).length;
      let next = level;
      if (log.length >= 45 && level < steps - 1 && missed(log.slice(-45)) > 11) {
        next = level + 1;
        calm = 0;
        if (live === null) {
          if (now - raisedAt < 5000) best = next;
        } else if (played < SCALER.probation) {
          wait *= 3;
          if (wait > SCALER.most) best = next;
          played = Infinity;
        }
      } else if (live !== null) {
        if (live) {
          played += dtMs;
          calm += dtMs;
        } else calm += dtMs * 0.15;
        if (dtMs > limit && missed(log.slice(-60)) > 3) calm = 0;
        if (log.length === 180 && level > best && calm >= (live ? wait * 2 : wait) && missed(log) <= 4) {
          next = level - 1;
          calm = played = 0;
        }
      } else if (log.length === 180 && level > best && missed(log) <= 4) {
        next = level - 1;
        raisedAt = now;
      }
      if (next !== level) {
        level = next;
        log = [];
        settleUntil = now + 1000;
      }
      return level;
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
