// The prototype's sign atlas, with this stadium's tunnel signs painted
// into a corner it leaves empty.
import { THREE } from "../../render/shared.js";
import { FONT } from "../../render/turf.js";
import { signTexture } from "../../render/stadium-signs.js";

const INK = "#10141b";
const shade = (hex, k) => `#${new THREE.Color(hex).lerp(new THREE.Color(INK), k).getHexString()}`;

export function paintSigns({ theme, snap }) {
  const t = signTexture({ theme, snap });
  const g = t.image.getContext("2d");
  const P = theme.home.primary, Q = theme.home.secondary || "#c8c8c8", A = theme.away.primary;
  const list = [[(theme.home.label || "HOME").toUpperCase(), shade(P, 0.35), Q], ["LOCKER ROOM", INK, Q], [(theme.away.label || "VISITORS").toUpperCase(), shade(A, 0.35), "#e8e8e8"], ["FIELD LEVEL", INK, Q]];
  list.forEach(([word, bg, bar], i) => {
    const x = 2048 + i * 512, y = 2560, w = 512, h = 256;
    g.save(); g.beginPath(); g.rect(x, y, w, h); g.clip(); g.translate(x, y);
    const l = g.createLinearGradient(0, 0, 0, h); l.addColorStop(0, bg); l.addColorStop(1, shade(bg, 0.5));
    g.fillStyle = l; g.fillRect(0, 0, w, h);
    g.fillStyle = bar; g.fillRect(0, h - 30, w, 16); g.fillRect(40, 36, w - 80, 5);
    g.font = `800 120px ${FONT}`;
    g.letterSpacing = "6px";
    const scale = Math.min(1, 420 / g.measureText(word).width);
    g.translate(w / 2, 132); g.scale(scale, scale);
    g.fillStyle = "#f1efe9"; g.textAlign = "center"; g.textBaseline = "middle"; g.fillText(word, 0, 0);
    g.restore();
  });
  // A cream panel blooms into a white bar beside the field: turn it over.
  g.save(); g.beginPath(); g.rect(2048, 1024 + 2 * 128, 2048, 128); g.clip();
  g.globalCompositeOperation = "difference"; g.fillStyle = "#d8d8d8"; g.fillRect(2048, 1024 + 2 * 128, 2048, 128);
  g.restore();
  t.needsUpdate = true;
  return t;
}
