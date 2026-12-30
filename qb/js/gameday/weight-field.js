import * as THREE from "./vendor/three.module.min.js";
import { FIELD_WIDTH } from "../sim/field.js";
import { TEX, SNOW_LINE, paintField } from "./field-paint.js";

// The lighter field painting. Nearly all of field-paint.js's detail lies
// inside the six-foot border, a little over half of the ground its texture
// covers. So only that part is painted finely, at four fifths of the
// density (the lighter picture draws three quarters of the pixels each
// way). The ground round it is a coarse painting, and the broken lines of
// the team areas out there are drawn by the shader.

export const CROP = { x0: -3, x1: FIELD_WIDTH + 3, y0: -13, y1: 113 };
export const DENSITY = 0.8;
// Texels a yard in the coarse painting: as many as the snow sheet has.
const COARSE = 6;
const SPAN_X = TEX.x1 - TEX.x0;
const SPAN_Y = TEX.y1 - TEX.y0;
const f = (v) => (v < 0 ? `(${v.toFixed(4)})` : v.toFixed(4));

// Sizes for a field whose full painting is `texH` texels long: the cropped
// canvas, the whole canvas it is a window on, and where the window sits.
export function cropLayout(texH, density = DENSITY) {
  const per = (texH / SPAN_Y) * density;
  const w = Math.round(((CROP.x1 - CROP.x0) * per) / 8) * 8;
  const h = Math.round(((CROP.y1 - CROP.y0) * per) / 8) * 8;
  const sx = w / (CROP.x1 - CROP.x0);
  const sy = h / (CROP.y1 - CROP.y0);
  return { w, h, fullW: SPAN_X * sx, fullH: SPAN_Y * sy, ox: (CROP.x0 - TEX.x0) * sx, oy: (TEX.y1 - CROP.y1) * sy };
}

// A stand-in for a canvas of fullW by fullH that paintField draws into,
// landing on `canvas` shifted by (ox, oy). paintField places everything
// with setTransform. `dashes: false` leaves out the team areas' lines.
export function windowOn(canvas, { fullW, fullH, ox = 0, oy = 0 }, dashes = true) {
  const ctx = canvas.getContext("2d");
  const own = {
    setTransform: (a, b, c, d, e, g) => ctx.setTransform(a, b, c, d, e - ox, g - oy),
    fillRect: (x, y, w, h) => {
      if (dashes || !(w === 0.2 && h === 0.9)) ctx.fillRect(x, y, w, h);
    },
  };
  const bound = new Map();
  const proxy = new Proxy(ctx, {
    get(t, k) {
      if (k === "setTransform" || k === "fillRect") return own[k];
      const v = t[k];
      if (typeof v !== "function") return v;
      let b = bound.get(k);
      if (!b) bound.set(k, (b = v.bind(t)));
      return b;
    },
    set(t, k, v) {
      t[k] = v;
      return true;
    },
  });
  return { width: fullW, height: fullH, getContext: () => proxy };
}

const PARS = `
        uniform sampler2D uAround;
        uniform vec3 uDash;
        // Yards of dash from the 25 up to t.
        float fieldDashes( float t ) {
          t = clamp( t, 0.0, 51.0 );
          float k = floor( t / 1.5 );
          return k * 0.9 + min( t - k * 1.5, 0.9 );
        }`;

const MAP = `
        {
          vec2 fAt = vQbW.xy;
          vec2 fUv = ( fAt - vec2( ${f(CROP.x0)}, ${f(CROP.y0)} ) ) / vec2( ${f(CROP.x1 - CROP.x0)}, ${f(CROP.y1 - CROP.y0)} );
          vec2 fDx = dFdx( fUv );
          vec2 fDy = dFdy( fUv );
          vec2 aUv = ( fAt - vec2( ${f(TEX.x0)}, ${f(TEX.y0)} ) ) / vec2( ${f(SPAN_X)}, ${f(SPAN_Y)} );
          vec2 aDx = dFdx( aUv );
          vec2 aDy = dFdy( aUv );
          vec2 fPx = max( fwidth( fAt ), vec2( 0.0005 ) );
          float inside = min( min( fAt.x - ${f(CROP.x0)}, ${f(CROP.x1)} - fAt.x ), min( fAt.y - ${f(CROP.y0)}, ${f(CROP.y1)} - fAt.y ) );
          float fine = smoothstep( 0.0, 0.6, inside );
          vec3 fCol = vec3( 0.0 );
          if ( fine > 0.0 ) fCol = textureGrad( map, fUv, fDx, fDy ).rgb;
          if ( fine < 1.0 ) {
            vec3 around = textureGrad( uAround, aUv, aDx, aDy ).rgb;
            float dx = fAt.x < 0.0 ? fAt.x + 6.1 : fAt.x - ${f(FIELD_WIDTH + 6.1)};
            float cover = turfBar( dx, 0.1, fPx.x );
            if ( cover > 0.0 ) {
              float t = fAt.y - 25.0;
              cover *= clamp( ( fieldDashes( t + fPx.y * 0.5 ) - fieldDashes( t - fPx.y * 0.5 ) ) / fPx.y, 0.0, 1.0 );
              // (Mixed as a canvas mixes, in display values.)
              vec3 shown = mix( sqrt( around ), uDash, cover * 0.7 );
              around = shown * shown;
            }
            fCol = mix( around, fCol, fine );
          }
          diffuseColor.rgb *= fCol;
        }`;

const bytesOf = (w, h) => Math.round((w * h * 4 * 4) / 3);

// Takes over painting the field of a scene. `tex` and `canvas` are the
// scene's own, `size` the full painting's [w, h].
export function createFieldPaint({ tex, canvas, mat, size }) {
  const layout = cropLayout(size[1]);
  const aroundCanvas = document.createElement("canvas");
  aroundCanvas.width = aroundCanvas.height = 0;
  const around = new THREE.CanvasTexture(aroundCanvas);
  around.colorSpace = THREE.SRGBColorSpace;
  around.anisotropy = 4;
  const aw = Math.round(SPAN_X * COARSE);
  const ah = Math.round(SPAN_Y * COARSE);
  around.onUpdate = () => {
    aroundCanvas.width = aroundCanvas.height = 0;
  };
  const U = { uAround: { value: around }, uDash: { value: new THREE.Color() } };
  const before = mat.onBeforeCompile;
  const key = mat.customProgramCacheKey;
  let cropped = false;
  mat.onBeforeCompile = function (shader, renderer) {
    before.call(this, shader, renderer);
    if (!cropped) return;
    Object.assign(shader.uniforms, U);
    shader.fragmentShader = shader.fragmentShader.replace("#include <map_fragment>", MAP).replace("float turfBar(", `${PARS}\n        float turfBar(`);
  };
  mat.customProgramCacheKey = function () {
    return key.call(this) + (cropped ? "|crop" : "");
  };
  return {
    get cropped() {
      return cropped;
    },
    get bytes() {
      return cropped ? bytesOf(layout.w, layout.h) + bytesOf(aw, ah) : bytesOf(size[0], size[1]);
    },
    paint(opts, lean) {
      if (lean !== cropped) {
        cropped = lean;
        // (A texture's storage keeps the size it was first given.)
        tex.dispose();
        if (!lean) around.dispose();
        mat.needsUpdate = true;
      }
      if (!lean) return paintField(canvas, opts);
      canvas.width = layout.w;
      canvas.height = layout.h;
      paintField(windowOn(canvas, layout), opts);
      aroundCanvas.width = aw;
      aroundCanvas.height = ah;
      paintField(windowOn(aroundCanvas, { fullW: aw, fullH: ah }, false), { ...opts, numbers: false });
      around.needsUpdate = true;
      U.uDash.value.set(opts.snow ? SNOW_LINE : opts.palette.line);
      const d = U.uDash.value;
      d.setRGB(Math.sqrt(d.r), Math.sqrt(d.g), Math.sqrt(d.b));
    },
  };
}
