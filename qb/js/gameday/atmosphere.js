// The light a game is played in: the kickoff time (a 1:00 day game, a late
// afternoon, a night game under the banks) and the weather, as plain numbers
// the scene applies. No rendering code here.

// One grade for every game that mounts the world. `sky` colors are as they
// show on screen. `cloud` is how much of the sky is covered (0..1) and how
// strongly the clouds stand out. `shade` is how much of the sun the bowl's
// own rim keeps off the stands across from it.
const TIMES = {
  day: {
    sky: { zenith: [0.11, 0.3, 0.7], mid: [0.38, 0.6, 0.88], horizon: [0.8, 0.87, 0.94], glow: [1.0, 0.95, 0.85], glowAmt: 0.24, cloud: [0.46, 0.62] },
    // Toward the sun. High over the left shoulder: short, clean shadows.
    sun: { dir: [-0.4, -0.36, 0.84], color: 0xfff0d8, intensity: 3.45 },
    second: null,
    // Cool sky light from the side away from the sun, so the shaded side of
    // a player keeps its form.
    rim: { dir: [0.5, 0.6, 0.62], color: 0xc4dcff, intensity: 0.5 },
    hemi: { sky: 0xc6dcff, ground: 0x667a50, intensity: 0.92 },
    env: 0.58,
    fog: { color: 0xd6e3f0, near: 200, far: 1150 },
    exposure: 0.9,
    lift: 0.16,
    crowd: 1,
    banks: 0,
    shade: 0.6,
    pool: null,
    palette: "day",
  },
  dusk: {
    // Late afternoon: a warm band low over the rim under a blue sky.
    sky: { zenith: [0.16, 0.32, 0.64], mid: [0.6, 0.68, 0.82], horizon: [1.0, 0.76, 0.48], glow: [1.0, 0.72, 0.42], glowAmt: 0.42, cloud: [0.48, 0.55] },
    // Low and warm: long shadows across the field.
    sun: { dir: [-0.57, -0.45, 0.57], color: 0xffdcae, intensity: 3.6 },
    second: null,
    rim: { dir: [0.55, 0.55, 0.62], color: 0xb4ccf8, intensity: 0.5 },
    hemi: { sky: 0xc4d4f4, ground: 0x66764c, intensity: 0.8 },
    env: 0.56,
    fog: { color: 0xe6d2b8, near: 190, far: 1050 },
    exposure: 0.92,
    lift: 0.12,
    crowd: 1,
    banks: 0.35,
    shade: 0.6,
    pool: null,
    palette: "day",
  },
  night: {
    sky: { zenith: [0.008, 0.016, 0.04], mid: [0.02, 0.036, 0.08], horizon: [0.06, 0.085, 0.15], glow: [0, 0, 0], glowAmt: 0, cloud: [0.5, 0.35] },
    // Two light banks throw crossed shadows; a third rims the players from
    // the far end so they stand off the turf.
    sun: { dir: [-0.62, -0.38, 0.69], color: 0xeef3ff, intensity: 2.75 },
    second: { dir: [0.66, -0.3, 0.69], color: 0xfff4e3, intensity: 1.95 },
    rim: { dir: [0.1, 0.8, 0.59], color: 0xc4d9ff, intensity: 1.65 },
    hemi: { sky: 0x94ade0, ground: 0x1c3424, intensity: 0.28 },
    env: 0.42,
    fog: { color: 0x0a101c, near: 170, far: 740 },
    exposure: 0.87,
    lift: 0.15,
    crowd: 0.46,
    banks: 1,
    shade: 0,
    // The field is the bright thing in the picture; the far end and the
    // sidelines fall away a little.
    pool: { radius: 80, amount: 0.44 },
    palette: "night",
  },
};

// time: day | dusk | night; weather: clear | wind | rain | snow. `vibrant`
// (first person) keeps the same grade a touch brighter, as that game's
// players have always been exposed.
export function atmosphereFor(theme, { vibrant = false } = {}) {
  const time = TIMES[theme.time] ? theme.time : "dusk";
  const wx = theme.weather || "clear";
  const { lift, ...base } = TIMES[time];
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
    rain: 0,
    turfRoughness: 0.94,
  };
  if (base.second) a.second = { ...base.second };
  if (base.rim) a.rim = { ...base.rim };
  let extra = lift;
  if (wx === "rain" || wx === "snow") {
    // Overcast: the sun is a soft glow, the sky does most of the lighting.
    const snow = wx === "snow";
    a.shade = 0;
    if (time !== "night") {
      a.sky = snow
        ? { zenith: [0.5, 0.56, 0.66], mid: [0.66, 0.71, 0.78], horizon: [0.82, 0.85, 0.9], glow: [0, 0, 0], glowAmt: 0, cloud: [0.8, 0.4] }
        : { zenith: [0.27, 0.32, 0.4], mid: [0.4, 0.45, 0.52], horizon: [0.56, 0.61, 0.67], glow: [0, 0, 0], glowAmt: 0, cloud: [0.85, 0.5] };
      a.sun.intensity *= snow ? 0.5 : 0.45;
      a.sun.color = 0xf0f4fa;
      a.hemi.intensity += snow ? 0.72 : 0.6;
      a.hemi.sky = 0xdfe8f4;
      a.hemi.ground = snow ? 0x7a8478 : 0x56684c;
      a.fog = snow ? { color: 0xd2d9e2, near: 100, far: 520 } : { color: 0x8f9bab, near: 120, far: 580 };
      a.exposure *= snow ? 0.97 : 0.92;
      a.banks = Math.max(a.banks, 0.65);
      extra += snow ? 0.01 : 0.02;
    } else {
      a.sky.cloud = [0.85, 0.4];
      a.fog = snow ? { color: 0x1c2638, near: 95, far: 400 } : { color: 0x0e1624, near: 100, far: 460 };
      a.hemi.intensity += 0.13;
    }
    a.env *= 0.83;
  }
  if (vibrant) a.exposure += extra;
  if (wx === "rain") {
    a.rain = 1;
    a.turfRoughness = 0.66;
  }
  if (wx === "snow") a.snow = 0.6;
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
