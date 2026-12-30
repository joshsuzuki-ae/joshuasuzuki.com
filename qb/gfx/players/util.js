// Helpers shared by the players' code and its pieces. Pieces import from
// here and never from dress.js, material.js or squad.js.
export const KIND = { gear: 0, jersey: 1, sock: 2, skin: 3, arm: 4, color: 5, hair: 6 };
export const TEXELS = 4; // per material in the palette
export const LEVEL = { FULL: 0, MID: 1, FAR: 2, INSIDE: 3, CAST: 4 };

export const FINISH = {
  white: 0.78, sat: 1.2, // albedo scale of pale kit, saturation
  skin: 1.3, skinMax: 0.6, eye: 0.7,
  beard: 0.022, // albedo of dark facial hair
};

export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
export const f = (v) => Number(v).toFixed(4);

export function linear(hex) {
  let s = String(hex || "#808080").replace("#", "");
  if (s.length === 3) s = [...s].map((c) => c + c).join("");
  const n = parseInt(s, 16);
  return [16, 8, 0].map((k) => { const c = ((Number.isFinite(n) ? n >> k : 128) & 255) / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
}
export const lum = (c) => c[0] * 0.2126 + c[1] * 0.7152 + c[2] * 0.0722;

// Holds back white and deepens colors, which the strong sun bleaches.
export function graded(c) {
  const l = lum(c), o = c.map((v) => Math.max(0, l + (v - l) * FINISH.sat));
  const k = 1 + (FINISH.white - 1) * smooth(0.35, 0.8, Math.min(...o));
  return o.map((v) => v * k);
}
export const kitColor = (hex) => graded(linear(hex));

// The pieces a body can wear, by part name.
export function partsOf(head, body) {
  const out = {};
  for (const set of head.bodies[body].sets) {
    for (const key in head.pieces) {
      const [s, part] = key.split("/");
      if (s === set) (out[part] ||= []).push(key);
    }
  }
  return out;
}

export function skinTint(head, hex) {
  const t = linear(hex), k = Math.min(FINISH.skin, FINISH.skinMax / Math.max(t[0], 0.01));
  return t.map((v, i) => clamp((v * k) / head.skinMean[i], 0.08, 2.4));
}
