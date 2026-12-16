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

// time: day | dusk | night; weather: clear | wind | rain | snow.
export function atmosphereFor(theme) {
  const time = TIMES[theme.time] ? theme.time : "dusk";
  const wx = theme.weather || "clear";
  const base = TIMES[time];
  const a = { ...base, key: `${time}|${wx}`, time, weather: wx, sky: { ...base.sky }, sun: { ...base.sun }, hemi: { ...base.hemi }, fog: { ...base.fog }, snow: 0, turfRoughness: 0.94 };
  if (base.second) a.second = { ...base.second };
  if (base.rim) a.rim = { ...base.rim };
  const wet = wx === "rain" || wx === "snow";
  if (wet) {
    // Overcast: the sun is a soft glow, the sky does most of the lighting.
    const night = time === "night";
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
  if (wx === "rain") a.turfRoughness = 0.5;
  if (wx === "snow") a.snow = 0.62;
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
