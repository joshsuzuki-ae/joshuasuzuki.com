// The quarterback's arms: the play-call band on his left forearm, and from
// inside his head a fuller wrist bend and a rolled hem on his sleeves.
// The geometry comes from
// scripts/qb-players-pack/pieces/arms.py and all detail is drawn here; a
// pack built without that geometry is left alone.
import { KIND, kitColor, lum } from "../util.js";

const BAND = 50, HEM = 51;
const g = (v) => Number(v).toFixed(5);
const v3 = (a) => `vec3(${a.map(g).join(", ")})`;
const sub = (a, b) => a.map((v, i) => v - b[i]);
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

const of = (c) => (c && c.head && c.head.arms && c.head.arms.bones ? c.head.arms : null);
const when = (fn) => (c) => { const A = of(c); return A ? fn(A) : ""; };

// uArms: x 1 when seen from inside, y 1 with the band on, z and w 1 when
// the left and right sleeve hems show.
const PARS = "uniform vec4 uArms;";

const VPARS = `${PARS}
// Turns v by the share k of the rotation R.
vec3 armsTurn(mat3 R, vec3 v, float k) {
  vec3 a = vec3(R[1].z - R[2].y, R[2].x - R[0].z, R[0].y - R[1].x);
  float s = length(a), c = (R[0].x + R[1].y + R[2].z - 1.0) * 0.5;
  if (s < 1e-5) return v;
  a /= s;
  float t = atan(s, c) * k, ct = cos(t), st = sin(t);
  return v * ct + cross(a, v) * st + a * dot(a, v) * (1.0 - ct);
}`;

// Blending two bones' matrices thins a bent wrist. Every point the wrist
// bends, on forearm, band and hand alike, moves toward where turning it
// about the joint would put it, so the seams between them stay shut. The
// move dies out before the fingers.
function skinned(A) {
  const [l0, l1, r0, r1] = A.bones;
  return `#ifdef USE_SKINNING
if (uArms.x > 0.5) {
  bool armsLeft = position.x > 0.0;
  int armsLo = armsLeft ? ${l0} : ${r0}, armsHa = armsLeft ? ${l1} : ${r1};
  ivec4 armsJ = ivec4(skinIndex + 0.5);
  float armsWl = dot(skinWeight, vec4(equal(armsJ, ivec4(armsLo)))), armsWh = dot(skinWeight, vec4(equal(armsJ, ivec4(armsHa))));
  if (armsWl > 0.0 && armsWh > 0.0 && armsWl + armsWh > 0.98 && aInfo.w < 254.5) {
    mat3 armsRa = mat3(getBoneMatrix(float(armsLo))), armsRb = mat3(getBoneMatrix(float(armsHa)));
    mat3 armsR = transpose(armsRa) * armsRb / dot(armsRa[0], armsRa[0]);
    vec3 armsV = skinVertex.xyz - ${v3(A.wrist)} * vec3(armsLeft ? 1.0 : -1.0, 1.0, 1.0);
    float armsW = armsWh / (armsWl + armsWh);
    vec3 armsLin = mix(armsV, armsR * armsV, armsW), armsRot = armsTurn(armsR, armsV, armsW);
    float armsK = 0.65 * (1.0 - smoothstep(0.82, 0.98, armsW));
    transformed += (bindMatrixInverse * vec4(armsRa * (armsRot - armsLin) * armsK, 0.0)).xyz;
  }
  if ((armsLeft ? uArms.z : uArms.w) < 0.5 && abs(plData(int(aInfo.x + 0.5) * 4 + 3).z - ${HEM}.0) < 0.5) transformed = vec3(0.0);
}
#endif`;
}

// Tape and sleeves stand a little proud of the skin.
const SHAPE = `if (uArms.x > 0.5 && aInfo.w < 253.5) {
  float armsT = aAux.x * 4.0;
  int armsM = int(aInfo.x + 0.5) * 4;
  if (armsT > 0.7 && armsT < 1.86 && abs(plData(armsM).w - ${KIND.arm}.0) < 0.5) {
    float armsA0 = plData(armsM + 1).w, armsA1 = plData(armsM + 2).w;
    vec2 armsB = plData(armsM + 3).xz;
    float armsSl = smoothstep(armsA0 - 0.02, armsA0 + 0.03, armsT) * (1.0 - smoothstep(armsA1 - 0.03, armsA1 + 0.01, armsT));
    float armsTp = smoothstep(armsB.x - 0.015, armsB.x + 0.02, armsT) * (1.0 - smoothstep(armsB.y - 0.03, armsB.y + 0.01, armsT));
    float armsFade = smoothstep(0.7, 0.9, armsT) * (1.0 - smoothstep(1.79, 1.855, armsT));
    plPos += normalize(objectNormal) * max(0.0010 * armsSl, 0.0016 * armsTp) * armsFade;
  }
}`;

function fragPars(A) {
  const d = sub(A.wrist, A.elbow), L = Math.hypot(...d), ax = d.map((v) => v / L);
  // Seen from outside the arm with the hand to the right, up the card runs along n x ax.
  const up = dot(cross(A.thumb, ax), A.palm) > 0 ? 1 : -1;
  const [half, rad, back] = A.band || [0.55, 0.5, -1.0], span = A.span || [9, 9];
  return `${PARS}
const float ARMS_HALF = ${g(half)}, ARMS_RAD = ${g(rad)}, ARMS_BACK = ${g(back * up)}, ARMS_UP = ${g(up)};
const float ARMS_HEM = ${g(A.hem)}, ARMS_B0 = ${g(span[0])}, ARMS_B1 = ${g(span[1])}, ARMS_L = ${g(L)}, ARMS_CUFF = ${g(A.cuff ?? -9)};
const vec3 ARMS_E = ${v3(A.elbow)}, ARMS_AX = ${v3(ax)}, ARMS_TH = ${v3(A.thumb)}, ARMS_PA = ${v3(A.palm)};
float armsHash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float armsBox(vec2 p, vec2 b, float r) { vec2 q = abs(p) - b + r; return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r; }
float armsIn(float d, float e) { return 1.0 - smoothstep(-e, e, d); }
float armsBell(float x) { return exp(-x * x); }
float armsWrap(float y, float c) { return mod(y + c * 0.5, c) - c * 0.5; }
// A run of short words along x, broken into strokes.
float armsWords(float x, float row, float e) {
  float w = x * 5.0 + armsHash(vec2(row, 3.0)) * 3.0, i = floor(w), f = fract(w);
  float gap = 0.12 + 0.2 * armsHash(vec2(i, row));
  float word = plBand(f, gap, 1.0, e * 5.0);
  float ch = x * 20.0, ci = floor(ch);
  float stroke = mix(0.7, 1.0, armsHash(vec2(ci, row + 9.0))) * mix(0.35, 1.0, plBand(fract(ch), 0.1, 0.9, e * 20.0));
  return word * mix(stroke, 0.8, smoothstep(0.3, 0.8, e * 20.0));
}
// A printed play card. q runs 0..1 across and up; e is a pixel in those units.
vec3 armsCard(vec2 q, float seed, float e) {
  vec3 paper = vec3(0.70, 0.70, 0.67), ink = vec3(0.025, 0.03, 0.045);
  vec2 n = vec2(2.0, 7.0), gq = q * n, id = floor(gq), f = fract(gq);
  vec2 ce = vec2(e) * n * vec2(1.0, 1.3);
  float row = id.y + id.x * 11.0 + seed;
  float h = armsHash(vec2(row, 1.7)), h2 = armsHash(vec2(row, 5.3));
  // each column has its own color, and a few calls are marked out
  vec3 col = id.x < 0.5 ? vec3(0.55, 0.05, 0.04) : vec3(0.04, 0.13, 0.48);
  if (seed > 40.0) col = id.x < 0.5 ? vec3(0.05, 0.32, 0.11) : vec3(0.75, 0.36, 0.03);
  vec3 c = paper;
  if (id.y > 5.5) {
    c = col;
    float title = plBand(f.x, 0.2, 0.8, ce.x) * plBand(f.y, 0.36, 0.64, ce.y) * armsWords(f.x * 1.3, row, ce.x);
    c = mix(c, paper, title * 0.9);
  } else {
    if (h > 0.8) c = mix(paper, h2 > 0.5 ? vec3(0.9, 0.75, 0.15) : col, 0.35);
    float tab = plBand(f.x, 0.05, 0.22, ce.x) * plBand(f.y, 0.18, 0.82, ce.y);
    float num = plBand(f.x, 0.09, 0.18, ce.x) * plBand(f.y, 0.36, 0.64, ce.y) * mix(0.4, 1.0, plBand(fract(f.x * 33.0), 0.2, 0.8, ce.x * 33.0));
    c = mix(c, mix(col, paper, num * 0.8), tab);
    float line = plBand(f.x, 0.28, 0.62 + 0.32 * h2, ce.x) * plBand(f.y, 0.33, 0.69, ce.y) * armsWords(f.x * 1.2, row, ce.x * 1.2);
    c = mix(c, ink, line);
  }
  vec2 gd = min(f, 1.0 - f);
  float rule = max(armsIn(gd.x - 0.006, ce.x), armsIn(gd.y - 0.025, ce.y));
  c = mix(c, ink, rule * 0.3);
  // far off, the print settles to its average
  vec3 avg = mix(paper, mix(col, ink, 0.4), 0.28);
  return mix(c, avg, smoothstep(0.3, 0.8, ce.y));
}`;
}

const PREP = `vec2 armsFw = fwidth(vPlAux.xy);
float armsE = clamp(max(armsFw.x, armsFw.y) * 0.75, 0.002, 0.2);
float armsPx = length(fwidth(vPlRest));`;

// The band. vPlAux: around from the main window and along toward the hand, in decimeters.
const GEAR = `if (vPl3.z > 49.5 && vPl3.z < 59.5) {
  int armsK = int(vPl3.z + 0.5);
  float e = armsE, near = uPlQ.x * (1.0 - smoothstep(0.012, 0.04, e));
  plN = vec2(0.0); plMetal = 0.0; plShell = 0.0; plOcc = 1.0; plLift = 0.0;
  if (armsK == ${BAND}) {
    vec2 p = vec2(vPlAux.y, vPlAux.x * ARMS_UP);
    float circ = 6.28318 * ARMS_RAD;
    float endD = ARMS_HALF - abs(p.x);
    vec3 body = vPl0.rgb, accent = vPl1.rgb;
    // neoprene with a fine knit
    vec2 kq = p * 90.0;
    float knit = sin(kq.x + kq.y) * sin(kq.x - kq.y) * near;
    plC = body * (1.0 + 0.12 * knit);
    plRough = 0.8; plCloth = 0.6; plLift = 0.00008 * knit;
    // bound edges in the band's own color, stitched down
    float bind = armsIn(endD - 0.07, e);
    float dash = step(0.4, fract(p.y * 24.0));
    float stitch = armsIn(abs(endD - 0.05) - 0.005, e) * dash * near;
    plC = mix(plC, accent * (1.0 + 0.06 * knit), bind);
    plC = mix(plC, mix(accent, body, 0.6), stitch * 0.6);
    plLift += 0.0007 * armsIn(endD - 0.07, 0.015);
    plOcc *= mix(0.55, 1.0, smoothstep(-0.01, 0.04, endD));
    // hook and loop strap in the wide gap between the windows
    float mid = ARMS_BACK * 0.5 + sign(ARMS_BACK) * circ * 0.5;
    vec2 sp = vec2(p.x, armsWrap(p.y - mid, circ));
    float sd = armsBox(sp, vec2(ARMS_HALF - 0.2, 0.26), 0.07);
    float strap = armsIn(sd, e);
    float fuzz = (armsHash(floor(p * 140.0)) - 0.5) * near;
    plC = mix(plC, body * (1.6 + 0.6 * fuzz) + 0.004, strap);
    plC = mix(plC, accent * 0.7, armsIn(abs(sp.y + 0.17) - 0.03, e) * strap);
    plLift += 0.0010 * armsIn(sd, 0.02);
    plOcc *= 1.0 - 0.3 * armsIn(abs(sd - 0.01) - 0.005, 0.025);
    // two windows under clear vinyl
    for (int i = 0; i < 2; i++) {
      vec2 w = vec2(p.x, armsWrap(p.y - (i == 0 ? 0.0 : ARMS_BACK), circ));
      vec2 hb = vec2(ARMS_HALF - 0.155, (i == 0 ? 0.66 : 0.58) * ARMS_RAD);
      float d = armsBox(w, hb, 0.05);
      if (d < 0.12) {
        float frame = armsIn(d - 0.05, e), win = armsIn(d, e);
        float seam = armsIn(abs(d - 0.028) - 0.005, e) * step(0.45, fract((w.x + w.y) * 26.0)) * near;
        plC = mix(plC, body * 0.75, frame);
        plC = mix(plC, accent * 0.75, seam * 0.7);
        plOcc *= 1.0 - 0.35 * armsIn(abs(d - 0.06) - 0.008, 0.03);
        // the outer card reads upright to someone facing him
        vec2 inner = ((i == 0 ? w : -w) / hb * 0.5 + 0.5 - 0.05) / 0.9;
        vec3 card = armsCard(clamp(inner, 0.0, 0.999), float(i) * 50.0 + vPl3.w, e / (hb.x * 1.8));
        card = mix(vec3(0.70, 0.70, 0.67), card, armsIn(armsBox(inner - 0.5, vec2(0.5), 0.0), e / hb.x * 0.5));
        // shade under the lip of the window
        card *= mix(0.6, 1.0, smoothstep(0.0, 0.05, -d));
        plC = mix(plC, card, win);
        plRough = mix(mix(plRough, 0.55, frame), 0.25, win);
        plCloth = mix(plCloth, 0.0, max(win, frame * 0.5));
        plShell = max(plShell, win * 0.3);
        plLift = mix(plLift, 0.0, win) + 0.0014 * armsIn(d - 0.05, 0.02) - 0.0009 * armsIn(d, 0.012);
      }
    }
  } else if (armsK == ${HEM}) {
    float v = vPlAux.x, a = atan(vPlAux.z, vPlAux.y);
    float ev = clamp(armsFw.x, 0.004, 0.2);
    float close = uPlQ.x * (1.0 - smoothstep(0.0012, 0.0035, armsPx));
    plCloth = 1.0;
    // elastic hem with a line of stitching
    float rib = sin(a * 72.0) * close;
    float st = armsIn(abs(v - 0.27) - 0.02, ev) * mix(0.5, step(0.35, fract(a * 12.0)), close);
    float lip = smoothstep(0.62, 0.9, v);
    plC = vPl0.rgb * (0.9 + 0.04 * rib) * (1.0 - 0.22 * st) * mix(1.0, 0.6, lip);
    plRough = 0.72; plOcc = mix(1.0, 0.65, lip);
    plLift = 0.0001 * rib - 0.0003 * armsIn(abs(v - 0.27) - 0.03, 0.04);
  }
}`;

// From inside: shade where the band, the hem and the jersey meet the arm,
// a stitched end on other sleeves, turns of tape and soft relief on bare skin.
const ARM = `if (uArms.x > 0.5) {
  float armsAt = vPlAux.x;
  bool armsLeft = vPlRest.x > 0.0;
  vec3 armsQ = vPlRest * vec3(armsLeft ? 1.0 : -1.0, 1.0, 1.0) - ARMS_E;
  float armsT = dot(armsQ, ARMS_AX) / ARMS_L + 1.0;
  // shade on the arm where it leaves the jersey's sleeve
  float armsUnder = (1.0 - smoothstep(ARMS_CUFF - 0.02, ARMS_CUFF + 0.14, armsAt)) * step(armsT, 1.0);
  plC *= 1.0 - 0.3 * armsUnder;
  plOcc = min(plOcc, 1.0 - 0.35 * armsUnder);
  if (armsT > 0.8 && armsT < 1.9) {
    float armsA = atan(dot(armsQ, ARMS_PA), dot(armsQ, ARMS_TH));
    float armsSl = plBand(armsAt, vPl1.w, vPl2.w, tEdge), armsTp = plBand(armsAt, vPl3.x, vPl3.z, tEdge);
    float armsHem = armsLeft ? uArms.z : uArms.w;
    float armsFade = smoothstep(1.0, 1.15, armsT) * (1.0 - smoothstep(1.7, 1.85, armsT));
    float armsBare = plSkin * armsFade;
    if (armsBare > 0.0) {
      // the hollow between the muscle masses, the tendons and one faint vein
      float groove = armsBell((armsA - 0.9) * 4.0) * smoothstep(1.05, 1.25, armsT) * (1.0 - smoothstep(1.4, 1.65, armsT));
      float tend = (armsBell((armsA - 1.4) * 9.0) + armsBell((armsA - 1.88) * 9.0)) * smoothstep(1.5, 1.66, armsT);
      float vein = armsBell((armsA - 0.3 - 0.12 * sin(armsT * 8.0) - 0.6 * (armsT - 1.4)) * 11.0) * smoothstep(1.15, 1.35, armsT) * (1.0 - smoothstep(1.55, 1.7, armsT));
      plLift += (0.0004 * vein + 0.0005 * tend - 0.0008 * groove) * armsBare;
      plC *= mix(vec3(1.0), vec3(0.96, 0.985, 1.0), vein * armsBare) * (1.0 - 0.06 * groove * armsBare);
    }
    if (armsSl > 0.0) {
      float hd = vPl2.w - armsAt;
      float st = (1.0 - smoothstep(0.0, 0.006 + tEdge * 0.5, abs(hd - 0.065))) * (1.0 - armsHem);
      float pull = sin(armsT * 34.0 + 2.0 * sin(armsA * 2.0 + armsT * 5.0)) * armsBell((hd - 0.2) * 9.0);
      plC *= 1.0 - armsSl * (0.22 * st + 0.025 * pull * uPlQ.x);
      plLift += armsSl * (0.0005 * pull - 0.0004 * st);
    }
    if (armsTp > 0.0) {
      float turn = fract(armsT * 14.0 + armsA / 6.28318);
      float lap = smoothstep(0.0, 0.15, turn) * (1.0 - 0.6 * turn);
      float k = armsTp * (1.0 - smoothstep(1.8, 1.86, armsT));
      plC *= 1.0 + k * (0.12 * lap - 0.07);
      plLift += k * 0.0005 * lap;
    }
    float armsAo = armsHem * (1.0 - smoothstep(0.0, 0.08, armsT - ARMS_HEM)) * step(ARMS_HEM - 0.03, armsT);
    if (armsLeft && uArms.y > 0.5) armsAo = max(armsAo, 1.0 - smoothstep(0.0, 0.09, max(ARMS_B0 - armsT, armsT - ARMS_B1)));
    armsAo *= 1.0 - smoothstep(1.8, 1.86, armsT);
    plC *= 1.0 - 0.35 * armsAo;
    plOcc = min(plOcc, 1.0 - 0.4 * armsAo);
  }
}`;

// The band's own color, lifted when too dark to read against the body.
function accentOf(hex) {
  const c = kitColor(hex), l = lum(c);
  if (l >= 0.08) return c;
  if (Math.max(...c) < 0.05) return kitColor("#8d9096");
  return c.map((v) => Math.min(1, (v * 0.08) / Math.max(l, 1e-3)));
}

export default {
  name: "arms",
  add: {
    vPars: when(() => VPARS),
    shape: when(() => SHAPE),
    skinned: when(skinned),
    fPars: when(fragPars),
    prep: when(() => PREP),
    gear: when(() => GEAR),
    arm: when(() => ARM),
  },
  uniforms: (c) => (of(c) ? { uArms: { value: new Float32Array(4) } } : {}),
  paint(row, m, L) {
    if (!m.arms || m.kind !== KIND.gear) return;
    row[14] = m.arms;
    if (m.arms === BAND) {
      const own = (L.own && L.own.wristband) || ["#f0efe9"];
      row.splice(0, 3, ...kitColor("#2a2c31"));
      row.splice(4, 3, ...accentOf(own[0]));
      row[15] = Math.round((L.phase || 0) * 2);
    } else if (m.arms === HEM) {
      row.splice(0, 3, ...kitColor(L.dress && L.dress.sleeveColor));
    }
  },
  squad(c) {
    const A = of(c);
    if (!A) return {};
    const hemmed = (L, s) => { const a = L.arms && L.arms[s]; return a && a.cover && Math.abs(a.cover[1] - A.hem) < 0.02 && a.cover[0] < A.hem - 0.1 ? 1 : 0; };
    return {
      make(me) {
        const u = me.u.uArms && me.u.uArms.value;
        if (!u || me.look.body !== A.body) return;
        const band = A.band && me.look.worn.includes("wristband") ? 1 : 0;
        u[1] = band; u[2] = band ? 0 : hemmed(me.look, "l"); u[3] = hemmed(me.look, "r");
      },
      show(me, lod) {
        const u = me.u.uArms && me.u.uArms.value;
        if (u) u[0] = lod === -2 && me.look.body === A.body ? 1 : 0;
      },
    };
  },
};
