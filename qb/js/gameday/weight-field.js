import * as THREE from "./vendor/three.module.min.js";
import { FIELD_WIDTH } from "../sim/field.js";
import { TEX, SNOW_LINE, paintField, tileNoise } from "./field-paint.js";

// The lighter field painting. Nearly all of field-paint.js's detail lies
// inside the six-foot border, a little over half of the ground its texture
// covers. So only that part is painted finely, at four fifths of the
// density (the lighter picture draws three quarters of the pixels each
// way). The ground round it is a coarse painting, and the broken lines of
// the team areas out there and the clumps in its grass are drawn by the
// shader.

export const CROP = { x0: -3, x1: FIELD_WIDTH + 3, y0: -13, y1: 113 };
export const DENSITY = 0.8;
// Texels a yard in the coarse painting: as many as the snow sheet has.
const COARSE = 6;
const SPAN_X = TEX.x1 - TEX.x0;
const SPAN_Y = TEX.y1 - TEX.y0;
const f = (v) => (v < 0 ? `(${v.toFixed(4)})` : v.toFixed(4));

// field-paint.js lays its clumps of grass in texels of the full painting,
// a tile of this many across. Here they keep that size and place.
const TILE = 256;
let clumps = null;
const clumpNoise = () => (clumps ||= tileNoise(TILE, 128, 2, 3));

// How strongly the clumps lie on the ground round the field, in
// field-paint.js's measure: under snow only a tenth of the first layer
// shows through the second.
export function clumpStrength(palette, snow) {
  return (palette.noise || 0) * (snow ? 0.8 + 1.6 * 0.12 : 1.6);
}

// The clumps for the shader: how dark in red, how light in green, each
// apart so that the smaller mipmaps keep their average.
export function clumpData() {
  const n = clumpNoise();
  const out = new Uint8Array(TILE * TILE * 2);
  for (let i = 0; i < n.length; i++) {
    const v = (n[i] - 0.5) * 2;
    out[i * 2] = Math.round(Math.max(0, -v) * 255);
    out[i * 2 + 1] = Math.round(Math.max(0, v) * 255);
  }
  return out;
}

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
// `grain` is the size [w, h] of the painting whose clumps to match, or
// null to leave the clumps out.
export function windowOn(canvas, { fullW, fullH, ox = 0, oy = 0 }, { dashes = true, grain } = {}) {
  const ctx = canvas.getContext("2d");
  let bare = false;
  const own = {
    setTransform: (a, b, c, d, e, g) => ctx.setTransform(a, b, c, d, e - ox, g - oy),
    fillRect: (x, y, w, h) => {
      if (bare) bare = false;
      else if (dashes || !(w === 0.2 && h === 0.9)) ctx.fillRect(x, y, w, h);
    },
    createPattern: (tile, repeat) => {
      if (grain === null) {
        bare = true;
        return "#000000";
      }
      const p = ctx.createPattern(tile, repeat);
      if (grain && p && p.setTransform) p.setTransform({ a: fullW / grain[0], d: fullH / grain[1] });
      return p;
    },
  };
  const bound = new Map();
  const proxy = new Proxy(ctx, {
    get(t, k) {
      if (Object.hasOwn(own, k)) return own[k];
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
        uniform sampler2D uClumps;
        uniform vec3 uClump;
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
          vec2 cUv = vec2( fAt.x - ${f(TEX.x0)}, ${f(TEX.y1)} - fAt.y ) * uClump.xy;
          vec2 cDx = dFdx( cUv );
          vec2 cDy = dFdy( cUv );
          float inside = min( min( fAt.x - ${f(CROP.x0)}, ${f(CROP.x1)} - fAt.x ), min( fAt.y - ${f(CROP.y0)}, ${f(CROP.y1)} - fAt.y ) );
          float fine = smoothstep( 0.0, 0.6, inside );
          vec3 fCol = vec3( 0.0 );
          if ( fine > 0.0 ) fCol = textureGrad( map, fUv, fDx, fDy ).rgb;
          if ( fine < 1.0 ) {
            vec3 around = textureGrad( uAround, aUv, aDx, aDy ).rgb;
            vec2 clumps = textureGrad( uClumps, cUv, cDx, cDy ).rg * uClump.z;
            vec3 laid = sRGBTransferOETF( vec4( around, 1.0 ) ).rgb * ( 1.0 - clumps.x - clumps.y ) + vec3( 10.0, 24.0, 8.0 ) / 255.0 * clumps.x + vec3( 235.0, 240.0, 200.0 ) / 255.0 * clumps.y;
            around = sRGBTransferEOTF( vec4( laid, 1.0 ) ).rgb;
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
  const clumpTex = new THREE.DataTexture(clumpData(), TILE, TILE, THREE.RGFormat);
  clumpTex.wrapS = clumpTex.wrapT = THREE.RepeatWrapping;
  clumpTex.magFilter = THREE.LinearFilter;
  clumpTex.minFilter = THREE.LinearMipmapLinearFilter;
  clumpTex.generateMipmaps = true;
  clumpTex.anisotropy = tex.anisotropy;
  clumpTex.needsUpdate = true;
  const U = { uAround: { value: around }, uDash: { value: new THREE.Color() }, uClumps: { value: clumpTex }, uClump: { value: new THREE.Vector3(size[0] / SPAN_X / TILE, size[1] / SPAN_Y / TILE, 0) } };
  const before = mat.onBeforeCompile;
  const key = mat.customProgramCacheKey;
  let cropped = false;
  mat.onBeforeCompile = function (shader, renderer) {
    before.call(this, shader, renderer);
    // (Always: three.js keeps the uniforms of the last program it made
    // when it goes back to one it made before.)
    Object.assign(shader.uniforms, U);
    if (!cropped) return;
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
      return cropped ? bytesOf(layout.w, layout.h) + bytesOf(aw, ah) + bytesOf(TILE, TILE) / 2 : bytesOf(size[0], size[1]);
    },
    paint(opts, lean) {
      if (lean !== cropped) {
        cropped = lean;
        // (A texture's storage keeps the size it was first given.)
        tex.dispose();
        if (!lean) {
          around.dispose();
          clumpTex.dispose();
        }
        mat.needsUpdate = true;
      }
      if (!lean) return paintField(canvas, opts);
      canvas.width = layout.w;
      canvas.height = layout.h;
      paintField(windowOn(canvas, layout, { grain: size }), opts);
      aroundCanvas.width = aw;
      aroundCanvas.height = ah;
      paintField(windowOn(aroundCanvas, { fullW: aw, fullH: ah }, { dashes: false, grain: null }), { ...opts, numbers: false });
      around.needsUpdate = true;
      // (A clump's cover is three times its distance from the middle.)
      U.uClump.value.z = 1.5 * clumpStrength(opts.palette, opts.snow);
      U.uDash.value.set(opts.snow ? SNOW_LINE : opts.palette.line);
      const d = U.uDash.value;
      d.setRGB(Math.sqrt(d.r), Math.sqrt(d.g), Math.sqrt(d.b));
    },
  };
}
