// Turns one of this folder's looks into the inputs surfaces read (inputs.js).
import { CENTER_X, MID_Y } from "../render/shared.js";
import { BANKS } from "./looks.js";

export const dirOf = ({ yaw, elev }) => [Math.cos(elev) * Math.cos(yaw), Math.cos(elev) * Math.sin(yaw), Math.sin(elev)];
const times = (c, k) => c.map((v) => v * k);
const plus = (a, b) => a.map((v, i) => v + b[i]);

// Where a bank hangs: out along its direction to the height of the rim.
export const hangOf = (b, z = 58) => { const d = dirOf(b), r = z / d[2]; return [CENTER_X + d[0] * r, MID_Y + d[1] * r, z]; };

export function specFor(L, name) {
  const base = { id: name, time: L.time, kind: L.kind, active: true };
  if (!L.relit) return base;
  const S = L.skyLook, wet = !!(L.rain || L.snow);
  const spec = {
    ...base, relit: true,
    wet: L.rain ? 1 : 0, snow: L.snow ? 1 : 0, overcast: wet ? 1 : 0,
    night: L.night ? 1 : L.time === "dusk" ? 0.35 : 0,
    flood: L.night ? 1 : L.time === "dusk" ? 0.6 : 0.35,
    glow: { lamp: L.lamp, house: L.house, led: L.led, glass: L.glass },
    ball: L.snow ? 1.3 : 1.4,
    mirror: L.night
      ? { low: times(L.stands, 0.03), high: plus(times(S.horizon, 1.5), S.glow) }
      : { low: times(L.skyAvg, 0.5), high: L.skyAvg.map((_, i) => (S.horizon[i] * 0.6 + S.zenith[i] * 0.4) * 1.3) },
  };
  if (L.night) Object.assign(spec, {
    banks: BANKS.map((b, i) => ({ dir: dirOf(b), at: hangOf(b), color: times(L.sunColor, i ? L.banks[i - 1] : L.sun), key: i === 0, glint: 0.9 })),
    onPlayers: L.onPlayers ?? 1, rim: L.rim, lift: L.lift ?? 0.12, pool: L.pool, stands: times(L.stands, L.crowd),
  });
  return { ...spec, ...L.inputs };
}
