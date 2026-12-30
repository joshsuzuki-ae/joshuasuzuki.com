// How the head turns through a play-action fake (see head-turn.js).
// A boot under center spins all the way round: he opens toward the run
// fake and carries on until the boot side comes into view. Every other
// fake turns partway and unwinds. Reduced only glances, and keeps
// downfield in view. Angles inside are degrees, + the way the head opens.
import { DEG, clamp, lerp, smooth, ease } from "./track.js";

// "mix", "partial" or "realistic".
export const STYLE = "mix";

// Each kind's usual fake, then the seconds after it ends by which a
// credited throw and a recommended one can first come.
const KINDS = { quick: [0.45, 0.32, 0.72], boot: [0.75, 0.67, 1.07], long: [1.0, 0.82, 1.22], deep: [0.75, 1.07, 1.47] };

// Keys are [seconds after the snap, yaw, pitch, yaw speed]. `leave` is the
// key he starts back from. `opens`: "fake" is away from the boot, "boot"
// toward it, "back" the side the back goes by on, "read" toward the first
// read.
const curve = (leave, keys, { opens = "back", roll = 0, fov = 0 } = {}) => ({ leave, keys, opens, roll, fov });

// A short look toward the back in the gun, who is soon ahead.
function glance(far, dip, shape = "") {
  const K = shape === "quick"
    ? [[0.04, 0, 0], [0.18, 0.45, 5], [0.38, 1, 0], [0.58, 0.5, -4.5], [0.82, 0, 0]]
    : shape === "long"
      ? [[0.05, 0, 0], [0.22, 0.4, 3.7], [0.52, 1, 0], [0.95, 0.5, -2], [1.3, 0, 0]]
      : [[0.05, 0, 0], [0.2, 0.4, 4.2], [0.44, 1, 0], [0.7, 0.53, -3.3], [1.0, 0, 0]];
  return curve(2, K.map(([t, k, v]) => [t, far * k, dip * k, far * v]));
}

export const STYLES = {
  realistic: {
    look: 0.45, soft: 0.12, most: 400,
    // Fastest speed home, least and most seconds.
    hurry: { throw: [600, 0.22, 0.58], move: [500, 0.26, 0.66], choose: [540, 0.25, 0.6], down: [460, 0.3, 0.7], off: [500, 0.26, 0.66] },
    curves: {
      "center.boot": curve(3, [[0.02, 0, 0, 0], [0.24, 58, -2, 360], [0.5, 148, -5.5, 300], [0.78, 198, -6, 170], [1.04, 268, -3.5, 340], [1.32, 331, -1, 160], [1.52, 354, -0.2, 60], [1.76, 360, 0, 0]], { opens: "fake", roll: 1.2, fov: 0.08 }),
      "center.deep": curve(3, [[0.04, 0, 0, 0], [0.26, 52, -2, 330], [0.56, 146, -6, 270], [0.8, 160, -6.5, 0], [1.06, 118, -4.5, -320], [1.36, 32, -1, -230], [1.68, 0, 0, 0]], { roll: 1.2, fov: 0.08 }),
      "center.long": curve(3, [[0.06, 0, 0, 0], [0.3, 54, -2, 320], [0.64, 150, -6, 220], [0.98, 162, -6.5, 0], [1.26, 118, -4.5, -310], [1.58, 32, -1, -220], [1.9, 0, 0, 0]], { roll: 1.2, fov: 0.08 }),
      "center.quick": curve(2, [[0.02, 0, 0, 0], [0.18, 36, -2, 340], [0.42, 92, -4.5, 0], [0.62, 58, -2.5, -320], [0.8, 16, -0.7, -140], [1.02, 0, 0, 0]], { opens: "read", roll: 0.8, fov: 0.06 }),
      "gun.boot": glance(40, -3.5),
      "gun.deep": glance(40, -3.5),
      "gun.long": glance(45, -3.5, "long"),
      "gun.quick": glance(25, -2.5, "quick"),
    },
  },
  partial: {
    look: 0.55, soft: 0.15, most: 275,
    hurry: { throw: [500, 0.22, 0.52], move: [420, 0.26, 0.6], choose: [460, 0.25, 0.55], down: [400, 0.3, 0.62], off: [420, 0.26, 0.6] },
    curves: {
      "center.boot": curve(3, [[0.04, 0, 0, 0], [0.26, 40, -1.5, 255], [0.56, 114, -4.5, 210], [0.78, 130, -5, 0], [1.04, 94, -3.5, -250], [1.32, 30, -1, -190], [1.62, 0, 0, 0]], { opens: "boot", fov: 0.06 }),
      "center.deep": curve(3, [[0.04, 0, 0, 0], [0.26, 40, -1.5, 255], [0.58, 118, -4.5, 210], [0.82, 136, -5, 0], [1.1, 96, -3.5, -250], [1.4, 28, -1, -180], [1.7, 0, 0, 0]], { fov: 0.06 }),
      "center.long": curve(3, [[0.06, 0, 0, 0], [0.3, 42, -1.5, 250], [0.66, 124, -4.5, 180], [1.0, 138, -5, 0], [1.3, 96, -3.5, -245], [1.62, 28, -1, -170], [1.92, 0, 0, 0]], { fov: 0.06 }),
      "center.quick": curve(2, [[0.02, 0, 0, 0], [0.18, 26, -1.5, 250], [0.42, 68, -3.5, 0], [0.62, 42, -2, -240], [0.8, 12, -0.5, -100], [1.02, 0, 0, 0]], { opens: "read", fov: 0.04 }),
      "gun.boot": glance(30, -2.5),
      "gun.deep": glance(30, -2.5),
      "gun.long": glance(35, -2.5, "long"),
      "gun.quick": glance(20, -2, "quick"),
    },
  },
  gentle: {
    look: 0.7, soft: 0.3, most: 130,
    hurry: { throw: [320, 0.22, 0.42], move: [280, 0.26, 0.48], choose: [300, 0.25, 0.45], down: [260, 0.3, 0.5], off: [280, 0.26, 0.48] },
    curves: {
      "center.boot": curve(2, [[0.08, 0, 0, 0], [0.3, 18, -1, 115], [0.72, 45, -2.5, 0], [1.08, 24, -1.3, -110], [1.45, 0, 0, 0]], { opens: "boot" }),
      "center.deep": curve(2, [[0.08, 0, 0, 0], [0.3, 16, -1, 105], [0.72, 40, -2.5, 0], [1.08, 21, -1.3, -100], [1.45, 0, 0, 0]]),
      "center.long": curve(2, [[0.1, 0, 0, 0], [0.36, 18, -1, 105], [0.9, 45, -2.5, 0], [1.3, 24, -1.3, -100], [1.72, 0, 0, 0]]),
      "center.quick": curve(2, [[0.04, 0, 0, 0], [0.2, 12, -0.8, 110], [0.46, 30, -2, 0], [0.7, 15, -1, -105], [0.98, 0, 0, 0]], { opens: "read" }),
      "gun.boot": glance(15, -1.5),
      "gun.deep": glance(15, -1.5),
      "gun.long": glance(18, -1.5, "long"),
      "gun.quick": glance(10, -1, "quick"),
    },
  },
};

// A pistol back starts behind him, as under center.
const stanceOf = (play) => (play.stance === "center" || (play.s && play.s.formDef && play.s.formDef.qb === "pistol") ? "center" : "gun");
// 0 on a wide picture, 1 on a phone held upright (uprightness in view.js).
const uprightOf = (aspect) => (aspect > 0 ? clamp((0.95 - aspect) / 0.4, 0, 1) : 0);
const deg = (r) => (Number.isFinite(r) ? clamp(r / DEG, -90, 90) : 0);

// Which set of curves a play gets. A spin is never scaled.
export function styleFor(play, style = STYLE) {
  if (play.level === "reduced" || (play.gain !== undefined && play.gain < 1)) return "gentle";
  if (style !== "mix") return style === "realistic" ? "realistic" : "partial";
  return stanceOf(play) === "center" && play.kind === "boot" ? "realistic" : "partial";
}

function hermite(ts, ys, m) {
  const n = ts.length;
  return (t) => {
    if (t <= ts[0]) return ys[0];
    if (t >= ts[n - 1]) return ys[n - 1];
    let i = 0;
    while (ts[i + 1] < t) i++;
    const h = ts[i + 1] - ts[i], u = (t - ts[i]) / h, u2 = u * u, u3 = u2 * u;
    return (2 * u3 - 3 * u2 + 1) * ys[i] + (u3 - 2 * u2 + u) * h * m[i] + (3 * u2 - 2 * u3) * ys[i + 1] + (u3 - u2) * h * m[i + 1];
  };
}

// Slopes that never overshoot, at rest at both ends.
function slopes(ts, ys) {
  const n = ts.length, m = new Array(n).fill(0);
  for (let i = 1; i < n - 1; i++) {
    const h0 = ts[i] - ts[i - 1], h1 = ts[i + 1] - ts[i];
    const d0 = (ys[i] - ys[i - 1]) / h0, d1 = (ys[i + 1] - ys[i]) / h1;
    if (d0 * d1 <= 0) continue;
    const a = 2 * h1 + h0, b = h1 + 2 * h0;
    m[i] = (a + b) / (a / d0 + b / d1);
  }
  return m;
}

// The authored slopes, carried over to keys moved in time and angle.
function carried(K, ts, ys) {
  const n = ts.length, m = new Array(n).fill(0);
  for (let i = 1; i < n - 1; i++) {
    const was = (K[i + 1][1] - K[i - 1][1]) / (K[i + 1][0] - K[i - 1][0]);
    const now = (ys[i + 1] - ys[i - 1]) / (ts[i + 1] - ts[i - 1]);
    const d0 = (ys[i] - ys[i - 1]) / (ts[i] - ts[i - 1]), d1 = (ys[i + 1] - ys[i]) / (ts[i + 1] - ts[i]);
    if (d0 * d1 <= 0 || !was) continue;
    const v = Math.abs((K[i][3] * now) / was);
    m[i] = Math.sign(d0) * Math.min(v, 2.5 * Math.min(Math.abs(d0), Math.abs(d1)));
  }
  return m;
}

function fastest(f, a, b) {
  const n = Math.max(8, Math.ceil((b - a) * 120)), dt = (b - a) / n;
  let top = 0, was = f(a);
  for (let i = 1; i <= n; i++) {
    const y = f(a + i * dt);
    top = Math.max(top, Math.abs(y - was) / dt);
    was = y;
  }
  return top;
}

// Lays the curve out for this play, from where he looks at the snap.
export function planTurn(play, style = STYLE) {
  const kind = KINDS[play.kind] ? play.kind : "deep";
  const stance = stanceOf(play);
  const name = styleFor({ ...play, kind }, style);
  const S = STYLES[name], C = S.curves[`${stance}.${kind}`], K = C.keys;
  const [usual, , answer] = KINDS[kind];
  const L = C.leave, last = K.length - 1;
  const spin = K[last][1] === 360;
  const A = K[L][1];
  const boot = play.boot || 0, back = play.side || -boot || 1;
  const read = deg(play.read), look = deg(play.look);
  const up = uprightOf(play.aspect);

  let way = back;
  if (C.opens === "fake") way = -boot || back;
  else if (C.opens === "boot") way = boot || back;
  else if (C.opens === "read" && Math.abs(read) > 4) way = Math.sign(read);
  // Under center the back comes up the middle, so a player looking well
  // the other way opens on his own side.
  if (!spin && stance === "center" && C.opens === "back" && way * look < -25) way = -way;
  const from = way * look;

  const fake = play.fake > 0 ? play.fake : usual;
  const extra = clamp(fake - usual, -0.25, 0.6);
  const t0 = K[0][0], tL = K[L][0], tE = K[last][0];
  // A longer fake stretches the way out. The way back keeps its length
  // and so stays as far ahead of the throws.
  let out = tL - t0 + (extra > 0 ? extra : extra * 0.7);
  let ret = tE - tL + (extra > 0 ? extra * 0.1 : extra * 0.3);
  let size = 1, peak = A;
  // A glance rides on the look. A big turn heads for a place on the field
  // and takes only part of the look with it.
  const keep = spin ? 0.5 : lerp(1, 0.4, smooth((A - 40) / 80));

  if (spin) {
    // Share the travel between the two legs, his back still to the
    // defense through the fake.
    peak = clamp(A + from, A - 32, A + 28);
    const o = (peak - from) / A, b = (360 + from - peak) / (360 - A);
    const lean = clamp((o - b) * 0.3, -0.1, 0.1);
    out += lean;
    ret += -lean + clamp((b - 1) * 0.3, 0, 0.08);
    // The same turn crosses a narrow picture faster.
    out += 0.06 * up;
    ret += 0.06 * up;
  } else {
    size = lerp(1, 0.7, up);
    if (extra < 0) size *= clamp(1 + extra, 0.7, 1);
  }
  const leave = t0 + out;
  let end = Math.min(leave + ret, Math.max(fake + answer + (spin ? 0.12 * up : 0), tE + Math.max(0, extra)));
  if (play.setTime > 0) end = Math.min(end, play.setTime + 0.2);
  end = Math.max(end, leave + 0.3);

  const ts = K.map(([t], i) => (i <= L ? t0 + ((t - t0) / (tL - t0)) * out : leave + ((t - tL) / (tE - tL)) * (end - leave)));
  const plain = K.map((k) => k[1]);
  const shape = hermite(ts, plain, carried(K, ts, plain));
  const most = spin ? S.most : S.most * lerp(1, 0.8, up);
  const lay = (ys) => hermite(ts, ys, carried(K, ts, ys));

  let path;
  if (spin) {
    path = lay(plain.map((y, i) => (i <= L ? lerp(from, peak, y / A) : lerp(peak, 360 + from, (y - A) / (360 - A)))));
    if (up > 0) {
      // On a narrow picture, an evener turn.
      const own = path, T = (end - t0) * 0.92;
      const even = (t) => {
        const u = clamp((t - t0) / T, 0, 1), a = 0.15, b = 0.35, c = 1 - (a + b) / 2;
        const g = (x) => x * x * x * (1 - x / 2);
        const d = u < a ? a * g(u / a) : u < 1 - b ? u - a / 2 : c - b * g((1 - u) / b);
        return from + (360 * d) / c;
      };
      path = (t) => lerp(own(t), even(t), 0.85 * up);
    }
  }
  else {
    const fit = (k) => {
      const F = A * k;
      let far = clamp(F - (1 - keep) * from, 0.6 * F, 1.15 * F);
      if (F > 60) far = Math.max(0.5 * F, Math.min(far, 168 - from));
      peak = from + far;
      path = lay(plain.map((y) => from + (far * y) / A));
    };
    fit(size);
    for (let n = 0; n < 3; n++) {
      const v = fastest(path, t0, end);
      if (v <= most * 1.01) break;
      size *= most / v;
      fit(size);
    }
  }
  const ps = K.map((k) => k[2] * lerp(1, 0.6, up));
  return {
    style: name, stance, kind, way, spin, from, keep, up, start: t0, leave, end, peak, path, most,
    far: spin ? 360 : peak - from,
    rides: spin ? 0 : name === "gentle" ? 1 : 1 - smooth((A - 35) / 30),
    pitch: hermite(ts, ps, slopes(ts, ps)),
    home: spin ? 360 : 0,
    top: fastest(path, t0, end),
    look: S.look, soft: S.soft, hurry: S.hurry,
    roll: C.roll * (1 - up),
    fov: C.fov * (1 - up),
    slack: Math.max(0, fake + answer + 0.1 - end),
    taken: (t) => smooth((t - t0) / (0.7 * out)),
    // How far the look has been handed back.
    given: (t) => (t <= leave ? 0 : t >= end ? 1 : clamp(spin ? (shape(t) - A) / (360 - A) : 1 - shape(t) / A, 0, 1)),
    along: (t) => (spin ? clamp((path(t) - from) / 360, 0, 1) : 0),
  };
}

// The fastest the host's way home gets over T seconds (homeFrom in
// head-turn.js).
function hurryPeak(e, v, T) {
  let C = Math.min(T * 0.6, 0.3);
  if (v * e < 0) C = clamp((2.4 * Math.abs(e)) / Math.abs(v), 0.02, C);
  const cruise = (-e - (v * C) / 3) / (0.6 * T);
  let top = 0;
  for (let i = 1; i < 30; i++) {
    const t = (T * i) / 30, u = t / T, c = Math.min(1, t / C);
    const k = u < 0.3 ? smooth(u / 0.3) : u < 0.5 ? 1 : smooth((1 - u) / 0.5);
    top = Math.max(top, Math.abs(v * (1 - c) * (1 - c) + cruise * k));
  }
  return top;
}

export function createModel(style = STYLE) {
  let P = null, was = 0, hand = 0, shown = 0, auto = 0, drift = 0, give = 0, clock = 0, pace = 1, lag = 0, share = 1, v = 0, drawn = 0;
  return {
    begin(play) {
      if (!play || !KINDS[play.kind]) return false;
      P = planTurn(play, style);
      was = drawn = P.from;
      hand = shown = auto = drift = give = clock = lag = v = 0;
      pace = 1;
      share = P.look;
      return true;
    },
    step(i, out) {
      const dt = Math.max(0, i.dt || 0);
      const raw = Number.isFinite(i.look) ? i.look / DEG : 0;
      const look = P.way * raw;
      // What the game turns by itself is held back and folded into the
      // way home. `eased`, where the host gives it, tells that from keys
      // and sticks.
      const eased = i.eased === undefined ? !i.byHand : !!i.eased;
      const d = look - was;
      if (eased) auto += d;
      else {
        // Looking along a fast sweep adds a little less.
        const along = d * v > 0 ? smooth((Math.abs(v) - 0.5 * P.most) / (0.5 * P.most)) : 0;
        hand += d;
        shown = clamp(shown + d * P.look * (1 - 0.35 * along), Math.min(0, hand) - 4, Math.max(0, hand) + 4);
      }
      was = look;
      share += ((eased ? P.soft : P.look) - share) * ease(dt, 12);
      drift += (auto - drift) * ease(dt, 7);
      // A glance gives way where the game already turns that way.
      give += (clamp(auto / Math.max(8, 0.7 * P.far), 0, 1) - give) * ease(dt, 14);

      // Pace the way home by how much of it the moved look leaves.
      const owed = hand - shown + (P.spin ? 0.5 : (1 - P.soft) * (1 - P.rides)) * auto;
      if (clock > P.leave - 0.15) {
        const rest = P.spin ? 360 + P.from - P.peak : Math.max(10, P.far);
        const now = Math.max(0.4 * rest, P.spin ? rest + owed : rest - owed);
        const want = clamp(rest / now, P.spin ? 0.92 : 0.85, P.up > 0.5 ? 1 : 1.15);
        pace += (want - pace) * ease(dt, 6);
      }
      const adv = dt * (pace < 1 ? lerp(pace, 1, smooth((lag - P.slack + 0.08) / 0.08)) : pace);
      lag += dt - adv;
      clock += adv;
      const t = clock;
      if (t >= P.end) { out.home = P.way * P.home * DEG; out.done = true; return; }

      const taken = P.taken(t), given = P.given(t);
      const held = taken * (1 - given);
      // The player's own look keeps its share while the head is turned.
      const mine = lerp(hand, shown, held);
      // The game's swing bends the path smoothly toward where it ends.
      let theirs;
      if (P.spin) {
        // Spread over the whole spin, a little more of it early when it
        // shortens the spin.
        const a = P.along(t), k = lerp(a, Math.sqrt(a), 0.5 * smooth(-drift / 40));
        theirs = lerp(drift * k, auto, given);
      } else {
        // With the turn it would add speed; against it, it would add to
        // the way home. A small glance rides on it.
        const k = lerp(0.75, 0.15, smooth((drift + 15) / 30));
        const bent = P.soft * auto + (1 - P.soft) * lerp(drift * k, auto, given);
        theirs = lerp(bent, auto - give * (P.path(t) - P.from), P.rides);
      }
      const y = P.path(t) + mine + theirs;
      if (dt > 0) v = (y - drawn) / dt;
      drawn = y;

      out.on = held;
      out.look = share;
      const kept = 1 - held * (1 - share);
      const off = y - look;
      out.yaw = (P.way * y - kept * raw) * DEG;
      // Cut short early in a spin, turning back is the shorter way.
      out.home = P.spin && off + 0.1 * v < 180 ? 0 : P.way * P.home * DEG;
      out.pitch = P.pitch(t) * DEG;
      if (P.roll) {
        const s = t - 0.08;
        const sp = (P.path(s + 0.04) - P.path(s - 0.04)) / 0.08;
        out.roll = P.way * P.roll * clamp(sp / Math.max(1, P.top), -1, 1) * smooth((P.end - t) / 0.3) * DEG;
      }
      // Under center the game's lens narrows over the first second. Hold
      // some of its width until he is nearly home.
      if (P.fov) out.fov = P.fov * smooth((t - 0.25) / 0.55) * (1 - smooth((t - (P.end - 0.45)) / 0.45));
    },
    hurry(why, left, v0) {
      const table = (P && P.hurry) || STYLES.partial.hurry;
      const [limit, least, most] = table[why] || table.move;
      const e = left / DEG, sp = clamp(Number.isFinite(v0) ? v0 : 0, -12, 12) / DEG;
      const cap = Math.max(limit, Math.abs(sp) * 1.1);
      let T = most;
      for (let k = least; k < most; k += 0.01) {
        if (hurryPeak(e, sp, k) <= cap) { T = k; break; }
      }
      // No slower home than the turn itself would have been.
      const rest = P ? P.end - clock : Infinity;
      if (rest < T && (e * sp <= 0 || Math.abs(e) < 10)) T = Math.max(0.18, rest);
      return T;
    },
  };
}
