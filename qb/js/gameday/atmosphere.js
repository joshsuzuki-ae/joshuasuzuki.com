// The light a game is played in: the kickoff time (a 1:00 day game, a late
// afternoon, a night game under the banks) and the weather, as plain numbers
// the scene applies. No rendering code here.

const TIMES = {
  day: {
    sky: { zenith: [0.12, 0.32, 0.72], mid: [0.4, 0.62, 0.92], horizon: [0.8, 0.88, 0.97], glow: [1.0, 0.95, 0.85], glowAmt: 0.22 },
    // Toward the sun. High over the left shoulder: short, clean shadows.
    sun: { dir: [-0.38, -0.3, 0.87], color: 0xfff3dd, intensity: 3.5 },
    second: null,
    rim: null,
    hemi: { sky: 0xcfe2ff, ground: 0x6f8f4f, intensity: 0.95 },
    env: 0.5,
    fog: { color: 0xdfe9f4, near: 190, far: 1000 },
    exposure: 0.9,
    crowd: 1,
    banks: 0,
    pool: null,
    palette: "day",
  },
  dusk: {
    sky: { zenith: [0.16, 0.36, 0.74], mid: [0.5, 0.68, 0.92], horizon: [1.0, 0.82, 0.62], glow: [1.0, 0.75, 0.45], glowAmt: 0.35 },
    // Low and warm: long shadows across the field.
    sun: { dir: [-0.56, -0.45, 0.58], color: 0xffe0b0, intensity: 3.6 },
    second: null,
    rim: null,
    hemi: { sky: 0xbfd8ff, ground: 0x6a8a4a, intensity: 0.75 },
    env: 0.5,
    fog: { color: 0xe9d2ae, near: 170, far: 900 },
    exposure: 0.92,
    crowd: 1,
    banks: 0.35,
    pool: null,
    palette: "day",
  },
  night: {
    sky: { zenith: [0.004, 0.008, 0.02], mid: [0.012, 0.02, 0.045], horizon: [0.035, 0.05, 0.1], glow: [0, 0, 0], glowAmt: 0 },
    // Two light banks throw crossed shadows; a third rims the players from
    // the far end so they stand off the turf.
    sun: { dir: [-0.62, -0.38, 0.69], color: 0xe6eeff, intensity: 2.7 },
    second: { dir: [0.66, -0.3, 0.69], color: 0xfff4e2, intensity: 1.9 },
    rim: { dir: [0.1, 0.8, 0.59], color: 0xbcd2ff, intensity: 1.7 },
    hemi: { sky: 0x8fa6d8, ground: 0x16301c, intensity: 0.22 },
    env: 0.35,
    fog: { color: 0x04060b, near: 150, far: 620 },
    exposure: 0.9,
    crowd: 0.42,
    banks: 1,
    // The field is the bright thing in the picture; the far end and the
    // sidelines fall away a little.
    pool: { radius: 74, amount: 0.5 },
    palette: "night",
  },
};

// Opt-in vibrant realistic broadcast lighting for first person (leaves QB1's
// default broadcast TIMES untouched).
const VIBRANT_TIMES = {
  day: {
    sky: { zenith: [0.06, 0.28, 0.78], mid: [0.22, 0.56, 0.95], horizon: [0.68, 0.86, 1.0], glow: [1.0, 0.95, 0.82], glowAmt: 0.30 },
    sun: { dir: [-0.42, -0.44, 0.79], color: 0xfff5e2, intensity: 3.55 },
    second: null,
    // Soft sky-bounce fill from the opposite side so dark uniforms keep rich
    // midtone color and shoulder-pad dimension without losing crisp shadows.
    rim: { dir: [0.48, 0.62, 0.62], color: 0xcce4ff, intensity: 0.65 },
    hemi: { sky: 0xc8e4ff, ground: 0x4b7838, intensity: 0.95 },
    env: 0.72,
    fog: { color: 0xd4e8fc, near: 290, far: 1450 },
    exposure: 1.02,
    crowd: 1,
    banks: 0,
    pool: null,
    palette: "fpDay",
  },
  dusk: {
    // Golden-hour gradient lifted above the stadium rim so helmet view sees
    // rich late-afternoon warmth transitioning into deep twilight cobalt.
    sky: { zenith: [0.12, 0.30, 0.68], mid: [0.86, 0.66, 0.44], horizon: [1.0, 0.70, 0.34], glow: [1.0, 0.70, 0.30], glowAmt: 0.52 },
    sun: { dir: [-0.58, -0.46, 0.55], color: 0xffd596, intensity: 3.75 },
    second: null,
    rim: { dir: [0.55, 0.55, 0.62], color: 0xaec8f8, intensity: 0.65 },
    hemi: { sky: 0xffdfb8, ground: 0x486e34, intensity: 0.85 },
    env: 0.68,
    fog: { color: 0xf2cfa0, near: 260, far: 1250 },
    exposure: 1.02,
    crowd: 1,
    banks: 0.42,
    pool: null,
    palette: "fpDusk",
  },
  night: {
    sky: { zenith: [0.008, 0.020, 0.058], mid: [0.020, 0.044, 0.110], horizon: [0.050, 0.082, 0.165], glow: [0, 0, 0], glowAmt: 0 },
    sun: { dir: [-0.62, -0.38, 0.69], color: 0xf4f8ff, intensity: 2.85 },
    second: { dir: [0.66, -0.3, 0.69], color: 0xfff5e4, intensity: 2.0 },
    rim: { dir: [0.1, 0.8, 0.59], color: 0xcce0ff, intensity: 1.6 },
    hemi: { sky: 0x9ab4e2, ground: 0x1e4426, intensity: 0.34 },
    env: 0.55,
    fog: { color: 0x091122, near: 220, far: 880 },
    exposure: 1.00,
    crowd: 0.36,
    banks: 1,
    pool: { radius: 86, amount: 0.38 },
    palette: "fpNight",
  },
};

// time: day | dusk | night; weather: clear | wind | rain | snow.
export function atmosphereFor(theme, { vibrant = false } = {}) {
  const table = vibrant ? VIBRANT_TIMES : TIMES;
  const time = table[theme.time] ? theme.time : "dusk";
  const wx = theme.weather || "clear";
  const base = table[time];
  const a = {
    ...base,
    key: `${time}|${wx}${vibrant ? "|v" : ""}`,
    time,
    weather: wx,
    sky: { ...base.sky },
    sun: { ...base.sun },
    hemi: { ...base.hemi },
    fog: { ...base.fog },
    snow: 0,
    turfRoughness: vibrant ? 0.88 : 0.94,
  };
  if (base.second) a.second = { ...base.second };
  if (base.rim) a.rim = { ...base.rim };
  const wet = wx === "rain" || wx === "snow";
  if (wet) {
    // Overcast: the sun is a soft glow, the sky does most of the lighting.
    const night = time === "night";
    if (vibrant) {
      if (!night) {
        if (wx === "snow") {
          a.sky = { zenith: [0.46, 0.58, 0.76], mid: [0.66, 0.75, 0.86], horizon: [0.84, 0.89, 0.95], glow: [0, 0, 0], glowAmt: 0 };
          a.sun.intensity *= 0.52;
          a.sun.color = 0xf4f8ff;
          a.hemi.intensity += 0.68;
          a.hemi.sky = 0xe8f1fc;
          a.hemi.ground = 0x5c7c58;
          a.fog = { color: 0xcfdceb, near: 135, far: 620 };
          a.exposure = 1.00;
          a.banks = Math.max(a.banks, 0.72);
        } else {
          a.sky = { zenith: [0.22, 0.30, 0.42], mid: [0.36, 0.45, 0.56], horizon: [0.54, 0.62, 0.72], glow: [0, 0, 0], glowAmt: 0 };
          a.sun.intensity *= 0.48;
          a.sun.color = 0xeef4ff;
          a.hemi.intensity += 0.62;
          a.hemi.sky = 0xd8e8fa;
          a.hemi.ground = 0x3b6833;
          a.fog = { color: 0x8ea4bc, near: 150, far: 680 };
          a.exposure = 0.96;
          a.banks = Math.max(a.banks, 0.78);
        }
      } else {
        a.fog = { color: wx === "snow" ? 0x1e2c44 : 0x101c30, near: 120, far: wx === "snow" ? 480 : 540 };
        a.hemi.intensity += 0.14;
        a.exposure = 0.99;
      }
      a.env *= 0.86;
    } else {
      const grey = wx === "snow" ? [0.62, 0.66, 0.72] : [0.36, 0.4, 0.45];
      if (!night) {
        a.sky = { zenith: grey.map((v) => v * 0.8), mid: grey, horizon: grey.map((v) => Math.min(1, v * 1.25)), glow: [0, 0, 0], glowAmt: 0 };
        a.sun.intensity *= wx === "snow" ? 0.5 : 0.42;
        a.sun.color = 0xf2f4f8;
        a.hemi.intensity += wx === "snow" ? 0.75 : 0.55;
        a.hemi.sky = 0xe6ecf4;
        a.fog = { color: wx === "snow" ? 0xd9dee6 : 0x8a939e, near: wx === "snow" ? 70 : 90, far: wx === "snow" ? 380 : 460 };
        a.exposure *= wx === "snow" ? 0.95 : 0.9;
        a.banks = Math.max(a.banks, 0.6);
      } else {
        a.fog = { color: wx === "snow" ? 0x1a2030 : 0x0a0e16, near: 70, far: wx === "snow" ? 300 : 380 };
        a.hemi.intensity += 0.12;
      }
      a.env *= 0.8;
    }
  }
  if (wx === "rain") a.turfRoughness = vibrant ? 0.48 : 0.5;
  if (wx === "snow") a.snow = vibrant ? 0.50 : 0.62;
  return a;
}

// Cloth in the wind: a flag on its pole, a streamer on top of an upright.
// Where it is `along` (0 at the pole, 1 at its free end) of its length
// `len`, as [dx, dy, dz] from where it is tied, into `out`. wind: { x, y }
// in yards a second as the simulation has it, or nothing for still air. In
// still air it hangs; from about 8 mph it stands straight out downwind, and
// it waves faster the harder it blows. t: seconds; phase: sets one cloth
// apart from the next; quick: how lively it is (a streamer more than a flag).
export function clothAt(out, along, len, wind, t = 0, phase = 0, quick = 1) {
  const wx = wind ? wind.x || 0 : 0;
  const wy = wind ? wind.y || 0 : 0;
  const sp = Math.hypot(wx, wy);
  const lift = Math.min(1, sp / 4);
  const ux = sp > 0.2 ? wx / sp : 1;
  const uy = sp > 0.2 ? wy / sp : 0;
  const d = along * len;
  const wave = Math.sin(t * (3 + sp * 0.8) * quick - along * 5.2 + phase) * 0.1 * len * (0.3 + lift) * along;
  out[0] = ux * d * lift - uy * wave;
  out[1] = uy * d * lift + ux * wave;
  out[2] = -(1 - lift) * d * 0.9;
  return out;
}
