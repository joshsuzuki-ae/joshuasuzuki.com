// The football as three.js objects. Every function takes the caller's own
// THREE namespace, so this folder imports nothing from any renderer.
//
//   const ball = createFootball(THREE, { stripes: false });
//   scene.add(ball.group);
//   ball.show({ at: [x, y, z], pose: { nose, lace }, size: 0.31, smear: 0.2 });
//   ball.trail({ at: (k) => [x, y, z], size: 0.31, camera, alpha: 0.3 });
import { onShell, profile, slope, LACES, laceAt, laceReach, SHELL_V, LACE_UV } from "./shape.js";
import { makeSkin } from "./skin.js";
import { clamp, cross, dot, length, smooth, square, sub, unit } from "./flight.js";

// Length of a regulation ball in yards.
export const FOOTBALL_LENGTH = 0.31;

const skins = new Map();
function skinFor(opts) {
  const key = JSON.stringify(opts);
  if (!skins.has(key)) skins.set(key, makeSkin(opts));
  return skins.get(key);
}
// For a caller that lets go of a skin's pixels once they are uploaded.
export const forgetSkins = () => skins.clear();

// Shell and raised laces in one indexed mesh. `aFold` moves each lace
// vertex down under the shell.
export function footballGeometry(THREE, { rings = 40, around = 48 } = {}) {
  const P = [];
  const N = [];
  const UV = [];
  const F = [];
  const I = [];
  const vOf = (y) => SHELL_V[0] + (y + 0.5) * (SHELL_V[1] - SHELL_V[0]);
  const p = [0, 0, 0];
  for (let j = 0; j <= rings; j++) {
    // Rings closer together toward the tips.
    const t = (j / rings) * 2 - 1;
    const y = 0.5 * (0.55 * t + 0.45 * Math.sin((t * Math.PI) / 2));
    const r = Math.max(0.0004, profile(y));
    const k = slope(clamp(y, -0.497, 0.497));
    const end = j === 0 || j === rings;
    const n = 1 / Math.hypot(1, k);
    for (let i = 0; i <= around; i++) {
      const u = i / around;
      const a = (u - 0.5) * Math.PI * 2;
      const c = Math.cos(a);
      const s = Math.sin(a);
      P.push(r * c, y, -r * s);
      if (end) N.push(0, Math.sign(y), 0);
      else N.push(c * n, -k * n, -s * n);
      UV.push(u, vOf(y));
      F.push(0, 0, 0);
    }
  }
  const row = around + 1;
  for (let j = 0; j < rings; j++)
    for (let i = 0; i < around; i++) {
      const a = j * row + i;
      I.push(a, a + 1, a + row, a + 1, a + row + 1, a + row);
    }

  // One flattened cord along a list of [y, across, height] stations.
  const cord = (path, width, thick, crosswise) => {
    const sides = 6;
    const base = P.length / 3;
    const q = [0, 0, 0];
    const under = [0, 0, 0];
    path.forEach(([y, s, h, w]) => {
      const r = profile(y);
      const a = s / r;
      onShell(y, a, 0, q);
      onShell(y, a, 1, p);
      const up = unit(sub(p, q));
      // Across the cord, on the leather.
      const fwd = onShell(y + 0.01, a, 0, [0, 0, 0]);
      const axial = unit(sub(fwd, q));
      const side = crosswise ? axial : unit(cross(axial, up));
      onShell(y, a, -0.012, under);
      for (let m = 0; m <= sides; m++) {
        const th = (m / sides) * Math.PI;
        const cw = Math.cos(th);
        const ch = Math.sin(th);
        const lift = h + ch * thick * w - 0.004;
        const o = [0, 1, 2].map((c) => q[c] + side[c] * cw * width * w + up[c] * lift);
        P.push(...o);
        N.push(...unit([0, 1, 2].map((c) => side[c] * cw * (thick / width) * 1.3 + up[c] * (ch + 0.25))));
        UV.push(LACE_UV[0], LACE_UV[1]);
        F.push(under[0] - o[0], under[1] - o[1], under[2] - o[2]);
      }
    });
    // Wind outward whichever way the cord runs.
    const at = (i) => P.slice(i * 3, i * 3 + 3);
    const i0 = base + 2;
    const flip = dot(cross(sub(at(i0 + 1), at(i0)), sub(at(i0 + sides + 1), at(i0))), N.slice(i0 * 3, i0 * 3 + 3)) < 0;
    for (let i = 0; i + 1 < path.length; i++)
      for (let m = 0; m < sides; m++) {
        const a = base + i * (sides + 1) + m;
        const b = a + sides + 1;
        if (flip) I.push(a, b, a + 1, a + 1, b, b + 1);
        else I.push(a, a + 1, b, a + 1, b + 1, b);
      }
  };
  const spine = [];
  for (let i = 0; i <= 16; i++) {
    const t = (i / 16) * 2 - 1;
    spine.push([t * (LACES.half + 0.022), 0, 0.002 - 0.01 * smooth((Math.abs(t) - 0.85) / 0.15), 1]);
  }
  cord(spine, LACES.spine, LACES.thick * 0.8, false);
  for (let i = 0; i < LACES.count; i++) {
    const y = laceAt(i);
    const R = laceReach(i);
    const path = [];
    for (let m = 0; m <= 10; m++) {
      const t = (m / 10) * 2 - 1;
      const arch = Math.max(0, 1 - t * t);
      path.push([y, t * (R + 0.003), LACES.lift * Math.sqrt(arch) * 0.8 - 0.004 * smooth((Math.abs(t) - 0.7) / 0.3), 0.75 + 0.25 * Math.min(1, arch * 4)]);
    }
    cord(path, LACES.thick, LACES.thick, true);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(P, 3));
  geo.setAttribute("normal", new THREE.Float32BufferAttribute(N, 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(UV, 2));
  geo.setAttribute("aFold", new THREE.Float32BufferAttribute(F, 3));
  geo.setIndex(I);
  geo.computeBoundingSphere();
  return geo;
}

// uSpiral: x smear (share of a turn), y how far the raised laces are
// folded away, z fill light, w rim light. uSpiralUp: world up.
const PARS = `
uniform vec4 uSpiral;
uniform vec3 uSpiralUp;`;
// Smear the skin round the axis over the frame's exposure.
const MAP = `
#ifdef USE_MAP
  vec4 sampledDiffuseColor;
  vec2 spiralDx = dFdx( vMapUv );
  vec2 spiralDy = dFdy( vMapUv );
  if ( uSpiral.x > 0.002 && vMapUv.y < 0.93 ) {
    spiralDx.x = max( abs( spiralDx.x ), uSpiral.x / 4.0 );
    vec4 sum = vec4( 0.0 );
    float wsum = 0.0;
    for ( int i = 0; i < 11; i ++ ) {
      float f = float( i ) / 10.0 - 0.5;
      float w = 1.0 - abs( f ) * 1.2;
      sum += textureGrad( map, vMapUv + vec2( f * uSpiral.x, 0.0 ), spiralDx, spiralDy ) * w;
      wsum += w;
    }
    sampledDiffuseColor = sum / wsum;
  } else sampledDiffuseColor = texture2D( map, vMapUv );
  diffuseColor *= sampledDiffuseColor;
#endif`;
const NORMAL = `
#include <normal_fragment_maps>
normal = normalize( mix( normal, nonPerturbedNormal, clamp( uSpiral.x * 14.0, 0.0, 0.8 ) ) );`;
const LIGHT = `
{
  vec3 spiralV = normalize( vViewPosition );
  float facing = clamp( dot( normal, spiralV ), 0.0, 1.0 );
  vec3 upV = normalize( ( viewMatrix * vec4( uSpiralUp, 0.0 ) ).xyz );
  float sky = 0.65 + 0.35 * dot( normal, upV );
  totalEmissiveRadiance += diffuseColor.rgb * uSpiral.z * sky;
  totalEmissiveRadiance += mix( diffuseColor.rgb * 2.0, vec3( 0.5, 0.42, 0.36 ), 0.35 ) * pow( 1.0 - facing, 3.0 ) * uSpiral.w * sky;
}
#include <emissivemap_fragment>`;

function addSpiralShading(material, uniforms) {
  const before = material.onBeforeCompile;
  const baseKey = material.customProgramCacheKey ? material.customProgramCacheKey() : "";
  material.onBeforeCompile = (shader, renderer) => {
    if (before) before.call(material, shader, renderer);
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nattribute vec3 aFold;\nuniform vec4 uSpiral;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\ntransformed += aFold * uSpiral.y;");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>${PARS}`)
      .replace("#include <map_fragment>", MAP)
      .replace("#include <normal_fragment_maps>", NORMAL)
      .replace("#include <emissivemap_fragment>", LIGHT);
  };
  material.customProgramCacheKey = () => `${baseKey}|football-spiral`;
}

// opts.material(params): makes the lit material from MeshStandardMaterial
//   parameters (default: a plain MeshStandardMaterial). Its own
//   onBeforeCompile is kept.
// opts.stripes, opts.leather, opts.laces, opts.width/height: the skin.
// opts.fill, opts.rim: extra light so the ball reads from far off.
// opts.up: the world's up. opts.castShadow.
export function createFootball(THREE, opts = {}) {
  const { material = (o) => new THREE.MeshStandardMaterial(o), fill = 0.12, rim = 0.25, up = [0, 0, 1], castShadow = true, stripes = false, ...rest } = opts;
  const skinOpts = { stripes };
  for (const k of ["leather", "laces", "width", "height"]) if (rest[k] !== undefined) skinOpts[k] = rest[k];
  const skin = skinFor(skinOpts);
  const tex = (data, srgb) => {
    const t = new THREE.DataTexture(data, skin.width, skin.height, THREE.RGBAFormat, THREE.UnsignedByteType);
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.ClampToEdgeWrapping;
    t.magFilter = THREE.LinearFilter;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.generateMipmaps = true;
    t.anisotropy = 8;
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    t.needsUpdate = true;
    return t;
  };
  const maps = [tex(skin.color, true), tex(skin.normal, false), tex(skin.rough, false)];
  const mat = material({ map: maps[0], normalMap: maps[1], normalScale: new THREE.Vector2(0.8, 0.8), roughnessMap: maps[2], roughness: 1, metalness: 0 });
  const U = { uSpiral: { value: new THREE.Vector4(0, 0, fill, rim) }, uSpiralUp: { value: new THREE.Vector3(...up) } };
  addSpiralShading(mat, U);
  const mesh = new THREE.Mesh(footballGeometry(THREE, rest.detail), mat);
  mesh.name = "football";
  mesh.castShadow = castShadow;
  mesh.scale.setScalar(FOOTBALL_LENGTH);

  const trail = createTrail(THREE, rest.trail);
  const group = new THREE.Group();
  group.name = "football-group";
  group.add(mesh, trail.mesh);

  const X = new THREE.Vector3();
  const Y = new THREE.Vector3();
  const Z = new THREE.Vector3();
  const M = new THREE.Matrix4();
  return {
    group,
    mesh,
    trailMesh: trail.mesh,
    // at: centre; pose: { nose, lace }; size: length; smear: radians of blur.
    show({ at, pose, size = FOOTBALL_LENGTH, smear = 0 }) {
      mesh.position.set(at[0], at[1], at[2]);
      mesh.scale.setScalar(size);
      const z = cross(pose.lace, pose.nose);
      M.makeBasis(X.set(...pose.lace), Y.set(...pose.nose), Z.set(...z));
      mesh.quaternion.setFromRotationMatrix(M);
      U.uSpiral.value.x = smear / (Math.PI * 2);
      U.uSpiral.value.y = smooth((smear - 0.06) / 0.16);
      trail.mesh.visible = false;
    },
    // Draws the trail; call after show(). See createTrail.
    trail: (o) => trail.show(o),
    setLight(f = fill, r = rim) {
      U.uSpiral.value.z = f;
      U.uSpiral.value.w = r;
    },
    dispose() {
      mesh.geometry.dispose();
      mat.dispose();
      for (const m of maps) m.dispose();
      trail.dispose();
    },
  };
}

// ------------------------------------------------------------- the trail

const SEGMENTS = 16;

function trailTexture(THREE) {
  const W = 128;
  const H = 32;
  const data = new Uint8Array(W * H * 4);
  for (let j = 0; j < H; j++)
    for (let i = 0; i < W; i++) {
      const u = (i + 0.5) / W; // 0 at the far end, 1 at the ball
      const across = ((j + 0.5) / H - 0.5) * 2;
      const soft = Math.exp(-across * across * 4.5) * (1 - smooth((Math.abs(across) - 0.75) / 0.25));
      const fade = Math.pow(u, 1.6) * smooth((1 - u) / 0.12);
      const o = (j * W + i) * 4;
      data[o] = data[o + 1] = data[o + 2] = 255;
      data[o + 3] = Math.round(255 * soft * fade);
    }
  const t = new THREE.DataTexture(data, W, H, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.magFilter = t.minFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}

export function createTrail(THREE, { renderOrder = 6, width = 0.68 } = {}) {
  const pos = new Float32Array((SEGMENTS + 1) * 6);
  const uv = [];
  const idx = [];
  for (let i = 0; i <= SEGMENTS; i++) {
    uv.push(i / SEGMENTS, 0, i / SEGMENTS, 1);
    if (i < SEGMENTS) idx.push(i * 2, i * 2 + 2, i * 2 + 1, i * 2 + 1, i * 2 + 2, i * 2 + 3);
  }
  const geo = new THREE.BufferGeometry();
  const attr = new THREE.BufferAttribute(pos, 3);
  attr.setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute("position", attr);
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1);
  const mat = new THREE.MeshBasicMaterial({ map: trailTexture(THREE), transparent: true, opacity: 0.3, depthWrite: false, toneMapped: false, fog: false, side: THREE.DoubleSide });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = "football-trail";
  mesh.renderOrder = renderOrder;
  mesh.visible = false;
  mesh.matrixAutoUpdate = false;
  mesh.frustumCulled = false;
  return {
    mesh,
    // at(k): point on the path from the far end (k = 0) to the ball (k = 1).
    // size: ball length. camera: the viewing camera. close: how much of the
    // trail stays when the ball fills the view (0 to 1).
    show({ at, size, camera, alpha = 0.3, tint = 0xffffff, close = 0.35 }) {
      const e = [camera.position.x, camera.position.y, camera.position.z];
      const pts = [];
      for (let i = 0; i <= SEGMENTS; i++) pts.push(at(i / SEGMENTS));
      const head = pts[SEGMENTS];
      const span = length(sub(head, pts[0]));
      mesh.visible = false;
      if (alpha <= 0.003 || span < size * 0.3) return false;
      const view = sub(e, head);
      const away = length(view);
      const dir = unit(sub(head, pts[SEGMENTS - 3]));
      // End on, a ribbon is only a smudge beside the ball.
      const c = dot(dir, unit(view));
      const sideOn = smooth((Math.sqrt(Math.max(0, 1 - c * c)) - 0.15) / 0.35);
      // Share of the view's height the ball takes.
      const tall = camera.isOrthographicCamera ? (size * camera.zoom) / (camera.top - camera.bottom) : size / (2 * Math.max(away, 1e-3) * Math.tan(((camera.fov || 45) * Math.PI) / 360));
      const near = 1 - (1 - close) * smooth((tall - 0.04) / 0.1);
      const a = alpha * sideOn * near;
      if (a <= 0.003) return false;
      let last = null;
      for (let i = 0; i <= SEGMENTS; i++) {
        const d = unit(sub(pts[Math.min(SEGMENTS, i + 1)], pts[Math.max(0, i - 1)]), dir);
        let side = cross(d, sub(e, pts[i]));
        side = length(side) > 1e-6 ? unit(side) : last || square(d, [0, 0, 1]);
        last = side;
        const w = 0.5 * width * size * (0.25 + 0.75 * Math.pow(i / SEGMENTS, 0.6));
        for (let k = 0; k < 3; k++) {
          pos[i * 6 + k] = pts[i][k] - side[k] * w;
          pos[i * 6 + 3 + k] = pts[i][k] + side[k] * w;
        }
      }
      attr.needsUpdate = true;
      geo.boundingSphere.center.set(head[0], head[1], head[2]);
      geo.boundingSphere.radius = span + size;
      mat.color.setHex(tint);
      mat.opacity = a;
      mesh.visible = true;
      return true;
    },
    hide() {
      mesh.visible = false;
    },
    dispose() {
      geo.dispose();
      mat.map.dispose();
      mat.dispose();
    },
  };
}
