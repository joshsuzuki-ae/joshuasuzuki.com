// The light a game is played in: the kickoff time (a 1:00 day game, a late
// afternoon, a night game under the banks) and the weather, as plain numbers
// the scene applies. No rendering code here.

const TIMES = {
  day: {
    sky: { zenith: [0.1, 0.28, 0.68], mid: [0.34, 0.56, 0.88], horizon: [0.76, 0.84, 0.93], glow: [1.0, 0.92, 0.78], glowAmt: 0.26, clouds: 0.42 },
    // Toward the sun. Over the left shoulder in the late afternoon: a warm
    // key and shadows that stretch out from the players.
    sun: { dir: [-0.56, -0.42, 0.66], color: 0xffe0b4, intensity: 4.1 },
    second: null,
    // Cool sky fill from the far side, so the shaded side of a player keeps
    // its shape.
    rim: { dir: [0.5, 0.6, 0.62], color: 0xa8c4ff, intensity: 0.5 },
    hemi: { sky: 0xb4ccff, ground: 0x5d6e48, intensity: 0.74 },
    env: 0.32,
    fog: { color: 0xdcdfe2, near: 190, far: 1000 },
    exposure: 0.93,
    crowd: 0.92,
    banks: 0,
    pool: null,
    palette: "day",
  },
  dusk: {
    sky: { zenith: [0.14, 0.26, 0.58], mid: [0.82, 0.62, 0.46], horizon: [1.0, 0.7, 0.4], glow: [1.0, 0.66, 0.32], glowAmt: 0.5, clouds: 0.5 },
    // Low and warm: long shadows across the field.
    sun: { dir: [-0.66, -0.5, 0.42], color: 0xffc080, intensity: 4.2 },
    second: null,
    rim: { dir: [0.55, 0.55, 0.62], color: 0x9fb8f0, intensity: 0.5 },
    hemi: { sky: 0x9fb0e0, ground: 0x5a5034, intensity: 0.55 },
    env: 0.3,
    fog: { color: 0xe8c49a, near: 170, far: 900 },
    exposure: 1.0,
    crowd: 0.88,
    banks: 0.35,
    pool: null,
    palette: "dusk",
  },
  night: {
    sky: { zenith: [0.004, 0.008, 0.02], mid: [0.012, 0.02, 0.045], horizon: [0.035, 0.05, 0.1], glow: [0, 0, 0], glowAmt: 0, clouds: 0.3 },
    // One bank leads and a second crosses it, so each player stands on a
    // shadow of his own; a third rims the players from the far end so they
    // stand off the turf.
    sun: { dir: [-0.55, -0.42, 0.72], color: 0xf2f5ff, intensity: 3.8 },
    second: { dir: [0.66, -0.3, 0.69], color: 0xfff1dc, intensity: 1.0 },
    rim: { dir: [0.1, 0.92, 0.38], color: 0xc4d6ff, intensity: 0.9 },
    hemi: { sky: 0x8fa6d8, ground: 0x1a2a1c, intensity: 0.2 },
    env: 0.5,
    fog: { color: 0x04060b, near: 150, far: 620 },
    exposure: 0.92,
    crowd: 0.24,
    banks: 1,
    // The field is the bright thing in the picture; the far end and the
    // sidelines fall away a little.
    pool: { radius: 70, amount: 0.55 },
    palette: "night",
  },
};

// Opt-in vibrant realistic broadcast lighting for first person (leaves QB1's
// default broadcast TIMES untouched).
const VIBRANT_TIMES = {
  day: {
    sky: { zenith: [0.07, 0.26, 0.7], mid: [0.24, 0.52, 0.9], horizon: [0.68, 0.82, 0.96], glow: [1.0, 0.93, 0.8], glowAmt: 0.3, clouds: 0.45 },
    sun: { dir: [-0.46, -0.44, 0.77], color: 0xfff0d8, intensity: 3.7 },
    second: null,
    // Soft sky-bounce fill from the opposite side so dark uniforms keep rich
    // midtone color and shoulder-pad dimension without losing crisp shadows.
    rim: { dir: [0.48, 0.62, 0.62], color: 0xc4dcff, intensity: 0.55 },
    hemi: { sky: 0xc4dcff, ground: 0x4c6440, intensity: 0.74 },
    env: 0.38,
    fog: { color: 0xd0e2f4, near: 290, far: 1450 },
    exposure: 1.0,
    crowd: 1.0,
    banks: 0,
    pool: null,
    palette: "fpDay",
  },
  dusk: {
    // Golden-hour gradient lifted above the stadium rim so helmet view sees
    // rich late-afternoon warmth transitioning into deep twilight cobalt.
    sky: { zenith: [0.12, 0.26, 0.62], mid: [0.86, 0.62, 0.42], horizon: [1.0, 0.68, 0.34], glow: [1.0, 0.68, 0.3], glowAmt: 0.52, clouds: 0.52 },
    sun: { dir: [-0.64, -0.5, 0.48], color: 0xffc98c, intensity: 3.95 },
    second: null,
    rim: { dir: [0.55, 0.55, 0.62], color: 0xa8c0f4, intensity: 0.6 },
    hemi: { sky: 0xc8c8e0, ground: 0x4a5634, intensity: 0.7 },
    env: 0.36,
    fog: { color: 0xeec89a, near: 260, far: 1250 },
    exposure: 1.02,
    crowd: 0.95,
    banks: 0.42,
    pool: null,
    palette: "fpDusk",
  },
  night: {
    sky: { zenith: [0.008, 0.02, 0.058], mid: [0.02, 0.044, 0.11], horizon: [0.05, 0.082, 0.165], glow: [0, 0, 0], glowAmt: 0, clouds: 0.3 },
    sun: { dir: [-0.55, -0.42, 0.72], color: 0xf6f8ff, intensity: 3.7 },
    second: { dir: [0.66, -0.3, 0.69], color: 0xfff2e0, intensity: 1.1 },
    rim: { dir: [0.1, 0.92, 0.38], color: 0xcce0ff, intensity: 0.95 },
    hemi: { sky: 0x9ab4e2, ground: 0x1e3424, intensity: 0.28 },
    env: 0.6,
    fog: { color: 0x091122, near: 220, far: 880 },
    exposure: 1.0,
    crowd: 0.26,
    banks: 1,
    pool: { radius: 82, amount: 0.42 },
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
    rain: wx === "rain",
    turfRoughness: vibrant ? 0.9 : 0.94,
  };
  if (base.second) a.second = { ...base.second };
  if (base.rim) a.rim = { ...base.rim };
  if (wx === "wind") a.sky.clouds = Math.min(1, a.sky.clouds + 0.15);
  const wet = wx === "rain" || wx === "snow";
  if (wet) {
    // Overcast: the sun is a soft glow, the sky does most of the lighting.
    const night = time === "night";
    if (vibrant) {
      if (!night) {
        if (wx === "snow") {
          a.sky = { zenith: [0.46, 0.56, 0.72], mid: [0.64, 0.72, 0.82], horizon: [0.82, 0.87, 0.93], glow: [0, 0, 0], glowAmt: 0 };
          a.sun.intensity *= 0.5;
          a.sun.color = 0xf4f8ff;
          a.hemi.intensity += 0.62;
          a.hemi.sky = 0xe8f1fc;
          a.hemi.ground = 0x6a7a6c;
          a.fog = { color: 0xcfdceb, near: 120, far: 560 };
          a.exposure = 0.98;
          a.banks = Math.max(a.banks, 0.72);
        } else {
          a.sky = { zenith: [0.22, 0.28, 0.38], mid: [0.34, 0.42, 0.52], horizon: [0.52, 0.59, 0.68], glow: [0, 0, 0], glowAmt: 0 };
          a.sun.intensity *= 0.46;
          a.sun.color = 0xeef4ff;
          a.hemi.intensity += 0.6;
          a.hemi.sky = 0xd8e8fa;
          a.hemi.ground = 0x3b5a36;
          a.fog = { color: 0x8a9eb4, near: 130, far: 600 };
          a.exposure = 0.96;
          a.banks = Math.max(a.banks, 0.78);
        }
        if (a.rim) a.rim.intensity *= 0.6;
      } else {
        a.fog = { color: wx === "snow" ? 0x1e2c44 : 0x101c30, near: 110, far: wx === "snow" ? 460 : 520 };
        a.hemi.intensity += 0.14;
        a.exposure = 0.99;
      }
      a.env *= 0.9;
    } else {
      const grey = wx === "snow" ? [0.6, 0.64, 0.7] : [0.34, 0.38, 0.44];
      if (!night) {
        a.sky = { zenith: grey.map((v) => v * 0.8), mid: grey, horizon: grey.map((v) => Math.min(1, v * 1.25)), glow: [0, 0, 0], glowAmt: 0 };
        a.sun.intensity *= wx === "snow" ? 0.48 : 0.42;
        a.sun.color = 0xf2f4f8;
        a.hemi.intensity += wx === "snow" ? 0.75 : 0.6;
        a.hemi.sky = 0xe6ecf4;
        a.hemi.ground = wx === "snow" ? 0x7a8478 : 0x4a5a44;
        a.fog = { color: wx === "snow" ? 0xd9dee6 : 0x8a939e, near: wx === "snow" ? 70 : 90, far: wx === "snow" ? 380 : 460 };
        a.exposure *= wx === "snow" ? 0.95 : 0.92;
        a.banks = Math.max(a.banks, 0.6);
        if (a.rim) a.rim.intensity *= 0.6;
      } else {
        a.fog = { color: wx === "snow" ? 0x1a2030 : 0x0a0e16, near: 70, far: wx === "snow" ? 300 : 380 };
        a.hemi.intensity += 0.12;
      }
      a.env *= 0.9;
    }
    a.sky.clouds = 1;
  }
  // Wet grass: the patches that hold water are glossier than this, the rest
  // rougher (scene.js).
  if (wx === "rain") a.turfRoughness = 0.62;
  if (wx === "snow") a.snow = vibrant ? 0.62 : 0.68;
  return a;
}

// How many drops of rain or flakes of snow are in the air round the camera
// on each quality rung (0 the best). The lowest still shows the weather.
const FALL = { rain: [2600, 2000, 1500, 1000, 700], snow: [2200, 1700, 1300, 900, 650] };
export function precipitationCount(weather, rung = 0, small = false) {
  const table = FALL[weather];
  if (!table) return 0;
  const n = table[Math.max(0, Math.min(table.length - 1, rung | 0))];
  return Math.round(small ? n * 0.6 : n);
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
