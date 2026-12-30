// Shading for the new renderer's football, as snippets for light.std().
// Seams, stitches, lace holes, the valve and the laces' stand-in are drawn
// from the point's place on the ball, so they stay sharp up close and can
// be filtered exactly over a pixel and over the arc of a frame's spin.
import { LACES } from "./shape.js";
import { CORD } from "./look-mesh.js";
import { GRAIN } from "./look-tex.js";

const f = (x) => (Number.isInteger(x) ? x.toFixed(1) : String(+x.toFixed(5)));
const v3 = (c) => `vec3(${c.map(f).join(", ")})`;

// Linear albedos.
export const HIDE_COLOR = [0.19, 0.042, 0.013];
export const HIDE_FAR = [0.225, 0.05, 0.016];
export const LACE_COLOR = [0.68, 0.65, 0.59];
// Width of one pebble in ball lengths (about 2 mm on a real ball).
export const PEBBLE = 0.0072;

const SHARED = /* glsl */ `
uniform vec4 uFbSpin;   // x: arc of spin blur (rad), y: raised laces folded away, z: readability help, w: quality (0 best)
uniform vec4 uFbHold;   // x: in first-person hands, y: grip, z: dirt, w: spin cue
uniform vec4 uFbMark;   // x: stripes, y: motion smear along the axis, z: contact with the ground, w: ball length on screen (share of view)
varying vec3 vFbP;
varying vec4 vFbA;
varying vec2 vFbC;
varying vec3 vFbX;
varying vec3 vFbY;
`;

export const V_PARS = /* glsl */ `${SHARED}
attribute vec4 aSkin;
attribute vec3 aFold;
attribute vec2 aCord;
`;
export const V_MAIN = /* glsl */ `
vFbP = position; vFbA = aSkin; vFbC = aCord;
vFbX = normalize((modelViewMatrix * vec4(1.0, 0.0, 0.0, 0.0)).xyz);
vFbY = normalize((modelViewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);
// A ball a dozen pixels long fills out a little, so its outline holds.
float swell = 0.014 * uFbHold.w * (1.0 - smoothstep(0.015, 0.05, uFbMark.w));
if (swell > 0.0 || (uFbSpin.y > 0.0 && aSkin.z > 0.5)) {
  transformed += normal * swell;
  if (aSkin.z > 0.5) transformed += aFold * uFbSpin.y;
  mvPosition = modelViewMatrix * vec4(transformed, 1.0);
  gl_Position = projectionMatrix * mvPosition;
}
`;

export const F_PARS = /* glsl */ `${SHARED}
uniform sampler2D tFbGrain;
uniform sampler2D tFbHide;
uniform vec3 uFbLevel;  // radiance a white matte face returns in this light, on average
uniform vec4 uFbLook;   // x: scale of the readability glow, y: body lift, z: rim, w: overcast
uniform vec4 uFbFar;    // x: depth of the leather far off, y: light in the white marks, z: extra stripe width, w: shade under the ball
uniform vec3 uFbGlow;   // the light white marks and the rim take far off, never far below a clear day's
uniform vec4 uFbHand[2]; // hands on the ball, in its own frame; w: strength

float fbRough = 0.6, fbCav = 1.0, fbOcc = 1.0, fbSpec = 1.0, fbSheen = 1.0, fbWhite = 0.0, fbWetK = 0.0, fbFilm = 1.0;
vec2 fbTilt = vec2(0.0);
vec2 fbG = vec2(0.0);
vec3 fbT = vec3(1.0, 0.0, 0.0), fbB = vec3(0.0, 1.0, 0.0);

const float FB_Q = 1.5707963;
const float FB_HALF = ${f(CORD.half)};
const float FB_PITCH = ${f(CORD.pitch)};
const float FB_TILE = ${f(1 / (PEBBLE * GRAIN.cells))};

// Share of a window w wide about x that lies in [lo, hi].
float fbBox(float x, float lo, float hi, float w) {
  float h = 0.5 * w;
  return clamp((min(x + h, hi) - max(x - h, lo)) / w, 0.0, 1.0);
}
// Softer shoulders than a box, for the arc of a spin.
float fbSoft(float x, float lo, float hi, float w) {
  return 0.5 * (fbBox(x, lo, hi, w * 0.6) + fbBox(x, lo, hi, w * 1.4));
}
// The same for stripes of half width hw repeating every p, centred on multiples of p.
float fbRep(float x, float hw, float p, float w) {
  float a = x - 0.5 * w + hw, b = x + 0.5 * w + hw;
  float ia = floor(a / p) * 2.0 * hw + min(mod(a, p), 2.0 * hw);
  float ib = floor(b / p) * 2.0 * hw + min(mod(b, p), 2.0 * hw);
  return clamp((ib - ia) / w, 0.0, 1.0);
}
float fbReach(float y) { float t = y / FB_HALF; return ${f(LACES.across)} * (1.0 - 0.12 * t * t); }
`;

// Evaluates the surface into diffuseColor and the fb* globals.
export const COLOR = /* glsl */ `
{
  vec3 P = vFbP;
  float r = max(length(P.xz), 1e-4);
  float ang = atan(-P.z, P.x + 1e-7);
  vec3 T = vec3(P.z, 0.0, -P.x) / r;
  vec3 X = normalize(vFbX), Y = normalize(vFbY), Z = cross(X, Y);
  mat3 toV = mat3(X, Y, Z);
  vec3 dPx = dFdx(P), dPy = dFdy(P);
  vec3 Nl = normalize(vec3(dot(vNormal, X), dot(vNormal, Y), dot(vNormal, Z)));
  vec3 Tv = toV * T;
  fbT = dot(Tv, Tv) > 1e-12 ? normalize(Tv) : X;
  vec3 Bv = cross(normalize(vNormal), fbT);
  fbB = dot(Bv, Bv) > 1e-12 ? normalize(Bv) : Y;
  vec3 Bl = normalize(cross(Nl, T) + vec3(0.0, 1e-5, 0.0));
  // Footprint of a pixel on the skin, across and along.
  vec2 gx = vec2(dot(dPx, T), dot(dPx, Bl)), gy = vec2(dot(dPy, T), dot(dPy, Bl));
  float foot = max(length(dPx), length(dPy));
  float fa = max(abs(gx.x) + abs(gy.x), 2e-4), fb = max(abs(gx.y) + abs(gy.y), 2e-4) + uFbMark.y;
  float spin = uFbSpin.x;
  float help = uFbSpin.z, cue = uFbHold.w;
  // A shorter shutter than the full arc keeps laces and stripes readable.
  float wa = fa / max(r, 0.02) + spin * mix(0.85, 0.6, cue);   // window round the axis, radians
  float ws = wa * r;                     // and on the skin
  float ay = abs(P.y);

  vec2 huv = vec2(ang / 6.2831853 + 0.5, P.y + 0.5);
  vec2 hx = vec2(gx.x / (6.2831853 * max(r, 0.03)), dPx.y), hy = vec2(gy.x / (6.2831853 * max(r, 0.03)), dPy.y);
  vec4 hide;
  if (spin > 0.01) {
    float su = spin / 6.2831853;
    vec2 sx = vec2(max(abs(hx.x), su * 0.3), hx.y);
    hide = 0.25 * (textureGrad(tFbHide, huv - vec2(su * 0.375, 0.0), sx, hy) + textureGrad(tFbHide, huv - vec2(su * 0.125, 0.0), sx, hy)
                 + textureGrad(tFbHide, huv + vec2(su * 0.125, 0.0), sx, hy) + textureGrad(tFbHide, huv + vec2(su * 0.375, 0.0), sx, hy));
  } else hide = textureGrad(tFbHide, huv, hx, hy);

  // Grain, laid flat on each panel.
  float pq = ang / FB_Q, panel = floor(pq), pf = pq - panel;
  float da = (pf - 0.5) * FB_Q;
  float pid = mod(panel + 4.0, 4.0);
  // Panels pair up across the laces' axis, as a ball turned end for end shows them.
  float pair = pid < 0.5 || pid > 2.5 ? 0.0 : 1.0;
  float sgn = pid > 1.5 ? -1.0 : 1.0;
  vec2 g = vec2(da * r, vFbA.x) * sgn;
  mat2 rot = pair < 0.5 ? mat2(0.96, 0.28, -0.28, 0.96) : mat2(0.8, -0.6, 0.6, 0.8);
  vec2 guv = rot * g * FB_TILE + pair * 0.37;
  vec2 gdx = rot * gx * sgn * FB_TILE, gdy = rot * gy * sgn * FB_TILE;
  // Spinning, the grain draws out into faint streaks round the axis.
  gdx = mix(gdx, rot * vec2(spin * r * FB_TILE * 0.2, 0.0) * sgn, smoothstep(0.02, 0.1, spin));
  float ppp = foot / ${f(PEBBLE)};                 // pebbles to a pixel
  float calm = 1.0 - smoothstep(0.02, 0.12, spin);
  float seen = (1.0 - smoothstep(0.3, 0.95, ppp)) * mix(1.0 - smoothstep(0.5, 1.2, spin), 1.0, calm);
  const vec4 flatG = vec4(0.502, 0.502, 0.62, 0.47);
  vec4 gr = flatG;
  gdx *= 1.1; gdy *= 1.1;
  if (seen > 0.01 && (uFbSpin.w < 1.5 || seen > 0.3)) gr = textureGrad(tFbGrain, guv, gdx, gdy);
  // Further off, where single pebbles are lost, a coarser copy of the
  // grain stands in for the clusters the eye still picks up.
  float mid = smoothstep(0.3, 0.6, ppp) * (1.0 - smoothstep(1.0, 2.2, ppp)) * calm * step(uFbSpin.w, 1.5);
  if (mid > 0.01) {
    vec4 gc = textureGrad(tFbGrain, guv.yx * 0.4 + 0.21, gdx.yx * 0.4, gdy.yx * 0.4);
    float w = mid * 0.95 * (1.0 - seen), tot = seen + w;
    gr = (gr * seen + gc.yxzw * w) / tot;
    seen = tot;
  }
  fbG = guv;
  vec2 gs = ((gr.xy * 255.0 - 128.0) / 100.0) * rot * sgn;   // back to the skin's frame
  float gh = mix(0.62, gr.z, seen);
  float gtop = smoothstep(0.15, 0.75, gh);

  vec3 alb;
  if (vFbA.z > 0.5) {
    // Raised laces: waxed cotton cord with a fine twist.
    bool lengthwise = vFbA.z > 1.5;
    float fine = 1.0 - smoothstep(0.0008, 0.0025, foot);
    // Fibres run along the cord with a slight twist.
    float tw = sin(vFbC.x * 700.0 + vFbC.y * 9.0 + sin(vFbC.x * 230.0)) * fine;
    float fib = (sin(vFbC.y * 23.0 + vFbC.x * 60.0) * 0.6 + sin(vFbC.y * 41.0 - vFbC.x * 90.0) * 0.4) * fine;
    float grime = smoothstep(0.4, 0.8, hide.a * 0.5 + hide.b * 0.6);
    float edgeC = smoothstep(0.5, 1.0, abs(vFbC.y));
    alb = ${v3(LACE_COLOR)} * (0.97 + 0.015 * tw + 0.03 * fib);
    alb *= mix(vec3(1.0), vec3(0.86, 0.8, 0.72), grime * 0.7 + edgeC * 0.25);
    alb *= mix(vec3(0.66, 0.56, 0.47), vec3(1.0), smoothstep(0.3, 1.0, vFbA.w));
    alb *= mix(1.0, 0.92, hide.g);
    fbCav = vFbA.w;
    fbRough = 0.5 + 0.05 * fib + 0.1 * grime;
    fbSpec = 0.8; fbSheen = 0.5; fbWhite = 1.0;
    fbTilt = vec2(tw * 0.03, fib * 0.07);
    if (lengthwise) fbTilt = fbTilt.yx;
  } else {
    // Leather.
    float m = hide.r - 0.5, wear = hide.g;
    float tone = pair < 0.5 ? 1.03 : 0.96;
    alb = ${v3(HIDE_COLOR)} * tone * (1.0 + mix(0.75, 0.45, calm) * m) * (0.95 + 0.1 * hide.a);
    alb *= mix(vec3(1.0), vec3(0.94, 1.04, 1.08), smoothstep(0.0, 0.3, -m));
    // Crowns are burnished by handling; creases hold darker finish.
    alb *= mix(0.82, 1.07, gtop) * (1.0 + (0.42 - gr.w) * 0.5 * gtop * seen);
    float tipW = smoothstep(0.4, 0.49, ay);
    float worn = clamp(wear * 0.8 + tipW * 0.5, 0.0, 1.0);
    alb = mix(alb, alb * vec3(1.35, 1.5, 1.6) + vec3(0.01, 0.006, 0.004), worn * mix(0.3, 1.0, gtop) * 0.7);
    float relief = (1.0 - 0.55 * worn) * (1.0 - 0.6 * tipW);
    fbTilt = -gs * relief * seen * 0.9;
    fbCav = mix(1.0, mix(0.76, 1.0, gtop), seen * relief);
    fbRough = mix(mix(0.4, 0.46, calm), gr.w, seen) + 0.2 * m;
    fbRough += worn * 0.08 - 0.05 * (1.0 - smoothstep(0.1, 0.3, ay)) * (1.0 - worn);
    fbSpec = mix(1.0, mix(0.6, 1.15, gtop), seen);

    // Seams: a narrow cut between two rolled lips.
    float sd = (pf < 0.5 ? pf : pf - 1.0) * FB_Q * r;   // signed distance on the skin
    float ad = abs(sd);
    float tipK = smoothstep(0.02, 0.12, r);
    float cutW = 0.0013 + 0.0007 * tipK;
    float cut = fbRep(ang, cutW / max(r, 0.02), FB_Q, wa);
    float lipW = 0.013 * (0.4 + 0.6 * tipK);
    float lip = fbRep(ang, lipW * 0.5 / max(r, 0.02), FB_Q, max(wa, lipW / max(r, 0.02)));
    float sharp = 1.0 - smoothstep(0.004, 0.02, ws);
    float roll = (1.0 - smoothstep(0.0, lipW, ad)) * sharp;
    fbTilt *= 1.0 - 0.7 * roll;
    fbTilt.x += -sign(sd) * roll * 0.55 * tipK;
    // Stitches glimpsed in the cut, and the pucker each one pulls.
    float st = vFbA.x / 0.0135;
    float stF = fract(st) - 0.5;
    float stSeen = sharp * (1.0 - smoothstep(0.0015, 0.004, fb)) * tipK;
    float pucker = cos(st * 6.2831853) * (1.0 - smoothstep(0.003, 0.016, ad)) * stSeen;
    fbTilt.y += sin(st * 6.2831853) * 0.12 * (1.0 - smoothstep(0.002, 0.014, ad)) * stSeen;
    float thread = (1.0 - smoothstep(0.08, 0.22, abs(stF))) * (1.0 - smoothstep(cutW * 0.3, cutW * 0.9, ad)) * stSeen;
    alb *= 1.0 - 0.16 * lip - 0.06 * pucker;
    alb = mix(alb, alb * 0.3, cut * 0.9);
    alb = mix(alb, vec3(0.09, 0.05, 0.03), thread * 0.4);
    fbCav *= 1.0 - 0.28 * lip - 0.55 * cut;
    fbSpec *= (1.0 - 0.8 * cut) * (1.0 - 0.4 * lip);
    fbRough = mix(fbRough, 0.8, cut);

    // The laced stretch.
    float s = ang * r;
    float inL = fbBox(P.y, -${f(CORD.spineEnd)}, ${f(CORD.spineEnd)}, fb);
    if (ay < ${f(CORD.spineEnd + 0.08)} + fb && abs(s) < 0.2 + ws + cue * 0.3) {
      float li = clamp(floor((P.y + FB_HALF) / FB_PITCH), 0.0, ${f(LACES.count - 1)});
      float ly = -FB_HALF + (li + 0.5) * FB_PITCH, dy = P.y - ly;
      float R = fbReach(ly);
      float as = abs(s);
      float fold = uFbSpin.y;
      // Channel down the seam.
      float chan = fbBox(s, -0.012, 0.012, max(ws, 0.006)) * inL;
      alb *= 1.0 - 0.55 * chan; fbCav *= 1.0 - 0.5 * chan; fbSpec *= 1.0 - 0.6 * chan;
      // Holes, with the leather drawn toward each.
      vec2 hd = vec2(as - R - 0.001, dy);
      // A slit a little wider than the strap.
      float hr = length(vec2(hd.x * 1.3, max(abs(hd.y) - ${f(CORD.width * 0.68)}, 0.0)));
      float hole = (1.0 - smoothstep(0.0035, 0.006 + fa, hr)) * sharp;
      float pull = (1.0 - smoothstep(0.004, 0.024, hr)) * sharp;
      vec2 hdir = vec2(hd.x, sign(hd.y) * max(abs(hd.y) - ${f(CORD.width * 0.68)}, 0.0));
      hdir /= max(length(hdir), 1e-4);
      fbTilt += -vec2(hdir.x * sign(s), hdir.y) * pull * 0.7;
      // Shade the raised cord throws on the leather.
      float under = fbBox(s, -R, R, max(ws, 0.012)) * fbBox(dy, -${f(CORD.width + 0.001)}, ${f(CORD.width + 0.001)}, max(fb, 0.016));
      float near = fbBox(s, -R - 0.01, R + 0.01, max(ws, 0.03)) * fbBox(P.y, -FB_HALF, FB_HALF, 0.04);
      float ao = (0.32 * under + 0.08 * near) * (1.0 - 0.6 * fold);
      fbOcc *= 1.0 - ao;
      alb *= 1.0 - 0.35 * ao - 0.12 * pull;
      alb = mix(alb, vec3(0.018, 0.008, 0.005), hole * mix(0.9, 0.6, smoothstep(0.002, 0.006, fa)));
      fbCav *= 1.0 - 0.8 * hole; fbSpec *= 1.0 - hole;
      // Painted stand-in once the raised laces fold away.
      float grow = 1.0 + 0.6 * cue;
      float cw = ${f(CORD.width)} * (1.15 + 0.3 * cue);
      float endR = R * grow - cw * (1.0 - sqrt(max(0.0, 1.0 - (dy / cw) * (dy / cw)))) * sharp;
      // A wobbling spiral softens the gaps between the laces a little.
      float rows = fbRep(P.y + FB_HALF - 0.5 * FB_PITCH, min(cw, FB_PITCH * 0.5), FB_PITCH, fb + min(spin, 0.8) * 0.025 * (1.0 - cue)) * fbBox(P.y, -FB_HALF, FB_HALF, fb);
      float lc = rows * fbSoft(s, -endR, endR, ws);
      float ls = fbBox(s, -0.01, 0.01, ws) * inL;
      float lace = max(lc, ls * 0.85) * fold;
      vec3 lcol = ${v3(LACE_COLOR)} * 1.2 * mix(0.8, 1.0, lc / max(max(lc, ls), 1e-3));
      alb = mix(alb, lcol, lace);
      fbRough = mix(fbRough, 0.55, lace);
      fbCav = mix(fbCav, 1.0, lace); fbOcc = mix(fbOcc, 1.0, lace);
      fbWhite = lace;
      fbTilt *= 1.0 - lace;
    }

    // Inflation valve.
    {
      vec2 vd = vec2((ang - 2.05) * r, P.y - 0.0);
      float vr = length(vd);
      if (vr < 0.05 + ws) {
        float vw = max(fa, fb) ;
        float vis = 1.0 - smoothstep(0.01, 0.06, ws);
        float disc = (1.0 - smoothstep(0.0125 - vw, 0.0125 + vw, vr)) * vis;
        float ring = (1.0 - smoothstep(0.012, 0.024, vr)) * vis;
        float pin = (1.0 - smoothstep(0.002, 0.0035 + vw, vr)) * vis;
        vec2 vdir = vd / max(vr, 1e-4);
        fbTilt = mix(fbTilt, -vdir * 0.5 * smoothstep(0.006, 0.0125, vr) + vdir * 0.6 * pin, disc);
        fbTilt += -vdir * 0.4 * ring * (1.0 - disc);
        alb *= 1.0 - 0.35 * ring;
        alb = mix(alb, vec3(0.022, 0.02, 0.019) * (1.0 - 0.8 * pin), disc);
        fbRough = mix(fbRough, 0.42, disc);
        fbCav = mix(fbCav, 0.9, disc); fbSpec = mix(fbSpec, 0.9, disc);
        fbSheen = 1.0 - disc;
      }
    }

    // Stripes over the two panels beside the laces.
    if (uFbMark.x > 0.0) {
      float wide = 0.027 + uFbFar.z * cue;
      float ragged = (hide.a - 0.5) * 0.004 * (1.0 - cue);
      float band = fbBox(ay + ragged, 0.29 - wide, 0.29 + wide, fb * (1.0 - 0.3 * cue) + 0.0012);
      float around = fbSoft(ang, -FB_Q + 0.03, FB_Q - 0.03, wa);
      float paint = band * around * uFbMark.x;
      // Paint sits on the crowns and has rubbed thin in places.
      float chip = mix(1.0, 0.86 + 0.14 * gtop, seen) * (1.0 - 0.5 * smoothstep(0.1, 0.8, wear) * (1.0 - cue));
      paint *= chip * (1.0 - 0.7 * cut);
      alb = mix(alb, vec3(0.7, 0.67, 0.6) * mix(0.88, 1.03, gtop) * (0.92 + 0.16 * hide.r), paint);
      fbCav = mix(fbCav, 1.0, paint * 0.5);
      fbTilt *= 1.0 - 0.25 * paint;
      fbRough = mix(fbRough, fbRough + 0.06, paint);
      fbWhite = max(fbWhite, paint);
    }
  }

  // Grey skies wash leather out; hold its warmth under cloud.
  alb = mix(alb, alb * vec3(1.12, 1.02, 0.8), uFbLook.w * (1.0 - fbWhite));

  // Far off, richer leather and a broader light side so the turn reads,
  // and white marks that keep their strength when a pixel half covers them.
  if (help > 0.0 || cue > 0.0) {
    float side = fbBox(ang, -1.35, 1.35, max(wa, 0.9));
    vec3 rich = ${v3(HIDE_FAR)} * mix(1.0, mix(0.62, 1.1, side) * uFbFar.x, cue);
    fbWhite = min(fbWhite * (1.0 + 0.4 * cue), 1.0);
    alb = mix(alb, mix(rich, ${v3(LACE_COLOR)} * 1.4, fbWhite), help * mix(0.8, 1.0, cue));
  }

  // Soil and grass.
  if (uFbHold.z > 0.0) {
    float lvl = 0.9 - uFbHold.z * 0.36;
    float fine = (hide.a - 0.5) * 0.22 + (0.62 - gh) * 0.14;
    float soil = smoothstep(lvl, lvl + 0.2, hide.b + fine);
    float haze = smoothstep(lvl - 0.2, lvl + 0.1, hide.b + fine) * uFbHold.z;
#ifdef WX_SNOW
    float crumb = texture(tFbGrain, fbG * 0.7).w;
    float packed = smoothstep(0.35, 0.9, soil * 0.75 + (hide.a - 0.5) * 1.4 + (crumb - 0.47) * 1.6 * seen) * smoothstep(0.0, 0.6, soil);
    // Snow clings where the ball struck and on top; little stays underneath.
    packed *= 0.35 + 0.65 * smoothstep(-0.7, 0.1, inverseTransformDirection(normalize(vNormal), viewMatrix).z);
    alb = mix(alb, WX_SNOW_COLOR * 0.8, packed * 0.5);
    fbRough = mix(fbRough, 0.7, packed);
#elif defined(WX_WET)
    alb = mix(alb, vec3(0.13, 0.095, 0.06) * (0.5 + 1.0 * hide.a), soil * 0.85);
    fbRough = mix(fbRough, 0.6, soil);
    fbTilt *= 1.0 - 0.5 * soil;
    fbFilm = 1.0 - 0.7 * soil;
#else
    float grass = smoothstep(0.5, 0.8, hide.r + (hide.a - 0.5) * 0.5) * haze;
    alb = mix(alb, alb * vec3(0.8, 1.35, 1.1) + vec3(0.004, 0.008, 0.0), grass * 0.7);
    alb = mix(alb, vec3(0.15, 0.11, 0.07) * (0.6 + 0.8 * hide.a), soil * mix(0.7, 0.5 + 0.4 * (1.0 - gtop), seen) + haze * 0.1);
    fbRough = mix(fbRough, 0.85, soil);
    fbSpec *= 1.0 - 0.6 * soil;
#endif
  }

#ifdef WX_WET
  {
    // Soaked leather goes dark and deep; water stands in the creases.
    float wet = wxWet * (0.85 + 0.15 * hide.r);
    fbWetK = wet * fbFilm * (1.0 - 0.5 * fbWhite);
    vec3 soaked = alb * vec3(0.9, 0.76, 0.62);
    alb = mix(alb, soaked, wet * (1.0 - fbWhite) * mix(1.0, 0.6, help));
    alb *= 1.0 - 0.15 * wet * fbWhite * (1.0 - help);
    float bead = smoothstep(0.62, 0.8, hide.a) * seen;
    fbFilm = 0.7 + 0.6 * mix(hide.a, 0.4 + 0.6 * gtop, seen * 0.6);
    fbRough = mix(fbRough, mix(0.2, 0.3, gtop) - 0.06 * bead + 0.15 * fbWhite, wet * fbWetK);
    fbSpec = mix(fbSpec, mix(0.8, 1.25, gtop), wet);
    fbSheen *= 1.0 - 0.7 * wet;
    fbTilt *= 1.0 - 0.3 * wet;
  }
#endif
#ifdef WX_SNOW
  {
    float up = inverseTransformDirection(normalize(vNormal), viewMatrix).z;
    float still = 1.0 - smoothstep(0.02, 0.15, spin);
    // A light dusting caught in the creases of the upper side.
    float lie = smoothstep(0.45, 1.0, up + (hide.r - 0.5) * 0.5) * still * (1.0 - 0.6 * uFbHold.y) * (1.0 - help);
    float fleck = smoothstep(0.72, 0.95, hide.a + (0.62 - gh) * 0.5 + (lie - 0.5) * 0.25);
    float dust = wxSnow * lie * mix(0.1, 0.06 + fleck, 1.0 - smoothstep(0.003, 0.012, foot));
    alb *= mix(vec3(1.0), vec3(0.9, 0.86, 0.84), wxSnow * (1.0 - help));
    fbRough = mix(fbRough, fbRough * 0.85, wxSnow);
    alb = mix(alb, WX_SNOW_COLOR, dust * 0.55);
    fbRough = mix(fbRough, 0.8, dust * 0.6);
    fbSpec *= 1.0 - 0.5 * dust;
  }
#endif

  // Hands closed round the ball shade what lies beside and under them.
  if (uFbHold.y > 0.0) {
    vec3 wn = inverseTransformDirection(normalize(vNormal), viewMatrix);
    float below = smoothstep(0.3, -0.8, wn.z);
    float flank = smoothstep(0.35, 0.95, abs(P.z) / r) * (1.0 - smoothstep(0.2, 0.42, ay));
    float palm = smoothstep(0.2, -0.9, P.x / r);
    // Where the palms are known, their own shade replaces most of the guess.
    float known = max(uFbHand[0].w, uFbHand[1].w);
    float occ = 0.22 * below + (0.16 * flank + 0.1 * palm) * (1.0 - 0.6 * known);
    float touch = 0.0;
    for (int i = 0; i < 2; i++) {
      float hd = length(uFbHand[i].xyz - P);
      touch = max(touch, uFbHand[i].w * (1.0 - smoothstep(0.08, 0.42, hd)));
    }
    occ += 0.32 * touch;
    fbOcc *= 1.0 - clamp(occ, 0.0, 0.55) * uFbHold.y;
  }
  if (uFbMark.z > 0.0) {
    float low = inverseTransformDirection(normalize(vNormal), viewMatrix).z;
    fbOcc *= 1.0 - 0.6 * uFbMark.z * smoothstep(0.1, -0.9, low);
  }
  diffuseColor.rgb = max(alb, vec3(0.0));
}
`;

export const SURFACE = /* glsl */ `roughnessFactor = clamp(fbRough, 0.08, 1.0);`;

export const NORMAL = /* glsl */ `
normal = normalize(normal + fbT * fbTilt.x + fbB * fbTilt.y);
gxAo = fbOcc * mix(1.0, fbCav, 0.8);
`;

export const LIGHT = /* glsl */ `
{
  float nv = saturate(dot(normal, geometryViewDir));
  float nv0 = saturate(dot(nonPerturbedNormal, geometryViewDir));
  float help = uFbSpin.z, nearK = 1.0 - help;
  float up = gwn.z * 0.5 + 0.5;
  vec3 alb = material.diffuseContribution;
  float edge = 1.0 - nv;

  // Creases and the shade of the laces take direct light too.
  float cav = mix(1.0, fbCav, 0.55) * mix(1.0, fbOcc, 0.6);
  reflectedLight.directDiffuse *= cav;
  reflectedLight.directSpecular *= fbSpec * fbCav * fbOcc;
  reflectedLight.indirectSpecular *= fbSpec * mix(0.55, 1.0, fbCav) * mix(0.6, 1.0, fbOcc) * mix(1.0, 0.65, edge * edge) * mix(1.0, mix(0.45, 1.0, up), uFbLook.w) * mix(1.0, 0.7, fbWetK);
  float nl = dot(gwn, uSunDir);
  vec3 sun = uSunCol * 0.3183 * gxSun;
#ifdef FB_RIG
  // Lighting shapes fill and rim for the ball's role itself.
  sun *= gxPool(vGxW.xy) * FB_KEY;
#else
  // Up close, take back some of the flat fill players get and let the
  // sky shape the ball from above.
  reflectedLight.indirectDiffuse *= mix(1.0, mix(0.85, 1.15, up * up), nearK);
  reflectedLight.indirectSpecular *= mix(1.0, 0.9, nearK);
  // And some of the white edge light meant for cloth.
  {
    float cloth = smoothstep(0.3, 0.55, material.roughness);
    vec3 gsun = sun * cloth;
    reflectedLight.directSpecular = max(reflectedLight.directSpecular - gsun * 0.5 * pow(edge, 3.0) * saturate(nl + 0.3) * (0.3 + 0.7 * alb), vec3(0.0));
    reflectedLight.directDiffuse = max(reflectedLight.directDiffuse - alb * gsun * 0.4 * max(0.0, saturate((nl + 0.5) / 1.5) - saturate(nl)), vec3(0.0));
  }
#endif
  // A soft warm sheen where light grazes the pebbling.
  float fz = edge * edge * edge;
  vec3 sheenC = mix(alb * 2.2, vec3(0.32, 0.2, 0.13), 0.35) * fbSheen * fbCav * fbOcc;
  reflectedLight.directSpecular += sheenC * sun * fz * saturate(nl + 0.35) * 0.4 * (1.0 - 0.6 * uFbLook.w);
  reflectedLight.indirectSpecular += sheenC * uFbLevel * fz * (0.25 + 0.75 * up) * 0.4;
  // Light carried a little past the terminator, reddened.
  float wrapL = max(0.0, saturate((nl + 0.3) / 1.3) - saturate(nl));
  reflectedLight.directDiffuse += alb * sun * vec3(1.0, 0.6, 0.45) * wrapL * 0.35 * (1.0 - fbWhite);
#ifdef WX_WET
  {
    vec3 V = normalize(cameraPosition - vGxW);
    // A film of water over the pebbling mirrors the sky.
    vec3 Nf = normalize(mix(gwn0, gwn, 0.3));
    vec3 R = reflect(-V, Nf);
    float e2 = 1.0 - saturate(dot(Nf, V));
    float F = 0.06 + 0.7 * e2 * e2 * e2;
    float sky = smoothstep(0.3, 0.9, R.z);
    vec3 env = wxReflect(vGxW, R, 0.12) * (0.12 + 1.6 * sky * sky);
    reflectedLight.indirectSpecular += env * F * fbFilm * fbWetK * fbOcc * fbCav * mix(1.0, 0.2, help);
  }
#endif
  if (help > 0.0) {
    // Readability over any background comes from contrast inside the ball:
    // deep leather, bright marks and a light upper edge. The body is lifted
    // toward a steady level for this light, keeping its roundness.
    float k = help * uFbLook.x;
    float hideK = help * (1.0 - fbWhite);
    float form = 0.35 + 0.95 * up * up + 0.15 * nv0;
    vec3 body = alb * uFbLevel * form;
    vec3 now = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse;
    reflectedLight.indirectDiffuse += max(body * uFbLook.y * mix(0.8, 1.0, fbWhite) * k - now * 0.8, vec3(0.0)) * help;
    // Shade under the ball, and less of the sky's sheen washing it grey.
    float under = 1.0 - uFbFar.w * hideK * (1.0 - up);
    reflectedLight.directDiffuse *= under;
    reflectedLight.indirectDiffuse *= under;
    reflectedLight.indirectSpecular *= 1.0 - 0.4 * hideK;
    // Laces and stripes keep their light on the shaded side.
    reflectedLight.indirectDiffuse += alb * uFbGlow * uFbFar.y * fbWhite * help * min(k, 1.4);
    float rim = pow(1.0 - nv0, 3.0);
    vec3 rimC = mix(uFbGlow, vec3(dot(uFbGlow, vec3(0.333))), 0.5) * vec3(1.0, 0.86, 0.72);
    reflectedLight.indirectSpecular += rimC * rim * (0.15 + 0.85 * up) * uFbLook.z * k;
  }
}
`;
