import * as THREE from "../vendor/three.module.min.js";
import { FIELD_WIDTH } from "../../js/sim/field.js";
import { seen, memoryFade } from "../../js/sim/vision.js";
import { READ_COLORS } from "../../js/render/renderer.js";
import { TEX, paintField, paintNumberSheet } from "./field-paint.js";
import { createFigures, gaitPhase } from "./figures3d.js";
import { framePoints, fitShot, easeCam, safeArea } from "./cam.js";

// The WebGL stage both 3D looks are built on: one renderer, the painted
// field, the roster, the ball, the art on the turf (routes, lines, coverage
// after the play) and a 2D layer for the few labels. A look supplies the
// light, the surroundings, the materials and the camera.

THREE.Object3D.DEFAULT_UP.set(0, 0, 1);

const GHOST_UNI = { jersey: "#9fb0c8", pants: "#9fb0c8", socks: "#9fb0c8", helmet: "#9fb0c8", stripe: "#9fb0c8", mask: "#9fb0c8", skin: "#9fb0c8", shoe: "#9fb0c8", glove: "#9fb0c8" };

// Everything outside the quarterback's eyes loses its color and light. The
// same term goes into every material that should fog (turf, players, ball).
export function visionUniforms() {
  return {
    uVis: { value: new THREE.Vector4(0, 0, 0, 0) },
    uVisCone: { value: new THREE.Vector2(0.3, 0.8) },
    uVisTint: { value: new THREE.Color(0.02, 0.03, 0.05) },
    uVisAmt: { value: new THREE.Vector3(0.6, 0.85, 0) },
    uPool: { value: new THREE.Vector4(0, 0, 60, 0) },
  };
}

export function patchVision(material, U) {
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, U);
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vQbW;")
      .replace(
        "#include <project_vertex>",
        `#include <project_vertex>
        vec4 qbW = vec4( transformed, 1.0 );
        #ifdef USE_INSTANCING
          qbW = instanceMatrix * qbW;
        #endif
        vQbW = ( modelMatrix * qbW ).xyz;`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
        varying vec3 vQbW;
        uniform vec4 uVis;
        uniform vec2 uVisCone;
        uniform vec3 uVisTint;
        uniform vec3 uVisAmt;
        uniform vec4 uPool;`
      )
      .replace(
        "#include <tonemapping_fragment>",
        `{
          float pool = 1.0 - uPool.w * smoothstep( uPool.z * 0.5, uPool.z, length( ( vQbW.xy - uPool.xy ) * vec2( 1.0, vQbW.y > uPool.y ? 0.95 : 0.7 ) ) );
          gl_FragColor.rgb *= pool;
          if ( uVis.w > 0.5 ) {
            vec2 d = vQbW.xy - uVis.xy;
            float feel = 1.0 - smoothstep( 4.5, 6.5, length( d ) );
            float a = abs( atan( d.y, d.x ) - uVis.z );
            a = min( a, 6.2831853 - a );
            float s = max( feel, 1.0 - smoothstep( uVisCone.x, uVisCone.y, a ) );
            float g = dot( gl_FragColor.rgb, vec3( 0.299, 0.587, 0.114 ) );
            vec3 fogged = mix( mix( gl_FragColor.rgb, vec3( g ), uVisAmt.y ), uVisTint, uVisAmt.x );
            gl_FragColor.rgb = mix( fogged, gl_FragColor.rgb, s );
          }
        }
        #include <tonemapping_fragment>`
      );
  };
  material.customProgramCacheKey = () => "qbvis";
  return material;
}

function footballGeometry() {
  // A prolate spheroid with pointed ends: 11 in long, 6.7 in across.
  const pts = [];
  const n = 18;
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const y = -0.5 + t;
    const r = 0.305 * Math.pow(Math.max(0, 1 - Math.pow(Math.abs(y) * 2, 2.15)), 0.62);
    pts.push(new THREE.Vector2(Math.max(0.0001, r), y));
  }
  return new THREE.LatheGeometry(pts, 20);
}

function footballTexture() {
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 256;
  const g = c.getContext("2d");
  g.fillStyle = "#6a3418";
  g.fillRect(0, 0, 256, 256);
  // Pebbled leather.
  let seed = 99;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0), seed / 4294967296);
  for (let i = 0; i < 2600; i++) {
    g.fillStyle = rnd() < 0.5 ? "rgba(0,0,0,0.10)" : "rgba(255,200,150,0.07)";
    g.fillRect(rnd() * 256, rnd() * 256, 2, 2);
  }
  // Seams.
  g.fillStyle = "rgba(30,12,4,0.5)";
  for (const u of [0, 64, 128, 192]) g.fillRect(u - 1, 0, 2, 256);
  // White stripes on the two panels beside the laces: half the way around,
  // so they strobe as the ball spins.
  g.fillStyle = "#f3efe6";
  g.fillRect(64, 44, 128, 13);
  g.fillRect(64, 199, 128, 13);
  // Laces.
  g.fillRect(125, 92, 6, 72);
  for (let i = 0; i < 8; i++) g.fillRect(116, 95 + i * 9, 24, 4);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = THREE.RepeatWrapping;
  return t;
}

function softDisc(size = 64, inner = 0.2) {
  const c = document.createElement("canvas");
  c.width = size;
  c.height = size;
  const g = c.getContext("2d");
  const grd = g.createRadialGradient(size / 2, size / 2, size * inner * 0.5, size / 2, size / 2, size / 2);
  grd.addColorStop(0, "rgba(255,255,255,1)");
  grd.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = grd;
  g.fillRect(0, 0, size, size);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// Flat art on the turf (route lines, coverage after the play, the landing
// spot): one mesh rebuilt when its inputs change, drawn after the players so
// they stand in front of it.
function createTurfArt() {
  const MAXV = 6000;
  const pos = new Float32Array(MAXV * 3);
  const col = new Float32Array(MAXV * 4);
  const idx = new Uint16Array(MAXV * 3);
  const geo = new THREE.BufferGeometry();
  const aPos = new THREE.BufferAttribute(pos, 3);
  const aCol = new THREE.BufferAttribute(col, 4);
  const aIdx = new THREE.BufferAttribute(idx, 1);
  geo.setAttribute("position", aPos);
  geo.setAttribute("color", aCol);
  geo.setIndex(aIdx);
  const mat = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = 5;
  let nv = 0;
  let ni = 0;
  const c = new THREE.Color();
  const Z = 0.03;
  const vert = (x, y, r, g, b, a) => {
    pos[nv * 3] = x;
    pos[nv * 3 + 1] = y;
    pos[nv * 3 + 2] = Z;
    col[nv * 4] = r;
    col[nv * 4 + 1] = g;
    col[nv * 4 + 2] = b;
    col[nv * 4 + 3] = a;
    return nv++;
  };
  const api = {
    mesh,
    begin() {
      nv = 0;
      ni = 0;
    },
    // A ribbon through `pts` ({x,y}), `w` yards wide; dash: [on, off] yards.
    line(pts, color, w, alpha = 1, dash = null, arrow = 0) {
      if (pts.length < 2 || nv > MAXV - 400) return;
      c.set(color);
      const h = w / 2;
      let run = 0;
      for (let i = 0; i < pts.length - 1; i++) {
        const a = pts[i];
        const b = pts[i + 1];
        let dx = b.x - a.x;
        let dy = b.y - a.y;
        const L = Math.hypot(dx, dy);
        if (L < 1e-4) continue;
        dx /= L;
        dy /= L;
        const last = i === pts.length - 2;
        const end = last && arrow ? Math.max(0, L - arrow * 0.8) : L;
        const seg = (s0, s1) => {
          const v0 = vert(a.x + dx * s0 - dy * h, a.y + dy * s0 + dx * h, c.r, c.g, c.b, alpha);
          vert(a.x + dx * s0 + dy * h, a.y + dy * s0 - dx * h, c.r, c.g, c.b, alpha);
          vert(a.x + dx * s1 - dy * h, a.y + dy * s1 + dx * h, c.r, c.g, c.b, alpha);
          vert(a.x + dx * s1 + dy * h, a.y + dy * s1 - dx * h, c.r, c.g, c.b, alpha);
          idx[ni++] = v0;
          idx[ni++] = v0 + 1;
          idx[ni++] = v0 + 2;
          idx[ni++] = v0 + 1;
          idx[ni++] = v0 + 3;
          idx[ni++] = v0 + 2;
        };
        if (!dash) seg(0, end);
        else {
          const period = dash[0] + dash[1];
          let s = -(run % period);
          for (; s < end; s += period) {
            const s0 = Math.max(0, s);
            const s1 = Math.min(end, s + dash[0]);
            if (s1 > s0) seg(s0, s1);
          }
          run += L;
        }
        // Round the joins.
        if (!dash && i > 0) api.disc(a.x, a.y, h, color, alpha, 8);
        if (last && arrow) {
          const tx = a.x + dx * end;
          const ty = a.y + dy * end;
          const v0 = vert(b.x, b.y, c.r, c.g, c.b, alpha);
          vert(tx - dy * arrow * 0.55, ty + dx * arrow * 0.55, c.r, c.g, c.b, alpha);
          vert(tx + dy * arrow * 0.55, ty - dx * arrow * 0.55, c.r, c.g, c.b, alpha);
          idx[ni++] = v0;
          idx[ni++] = v0 + 1;
          idx[ni++] = v0 + 2;
        }
      }
    },
    disc(x, y, r, color, alpha = 1, n = 20, ry = r) {
      if (nv > MAXV - 60) return;
      c.set(color);
      const v0 = vert(x, y, c.r, c.g, c.b, alpha);
      for (let i = 0; i <= n; i++) {
        const a = (i / n) * Math.PI * 2;
        vert(x + Math.cos(a) * r, y + Math.sin(a) * ry, c.r, c.g, c.b, alpha);
        if (i) {
          idx[ni++] = v0;
          idx[ni++] = v0 + i;
          idx[ni++] = v0 + i + 1;
        }
      }
    },
    ring(x, y, r, w, color, alpha = 1, n = 36, ry = r, frac = 1) {
      if (nv > MAXV - 100) return;
      c.set(color);
      const steps = Math.max(2, Math.round(n * frac));
      for (let i = 0; i <= steps; i++) {
        const a = -Math.PI / 2 + (i / n) * Math.PI * 2;
        const ca = Math.cos(a);
        const sa = Math.sin(a);
        const v = vert(x + ca * (r - w / 2), y + sa * (ry - w / 2), c.r, c.g, c.b, alpha);
        vert(x + ca * (r + w / 2), y + sa * (ry + w / 2), c.r, c.g, c.b, alpha);
        if (i) {
          idx[ni++] = v - 2;
          idx[ni++] = v - 1;
          idx[ni++] = v;
          idx[ni++] = v - 1;
          idx[ni++] = v + 1;
          idx[ni++] = v;
        }
      }
    },
    end() {
      geo.setDrawRange(0, ni);
      aPos.needsUpdate = true;
      aCol.needsUpdate = true;
      aIdx.needsUpdate = true;
    },
  };
  return api;
}

export const readColor = (n) => READ_COLORS[(n - 1) % READ_COLORS.length] || "#888";

// A route drawn only as far downfield as `maxY`: deep routes end in an
// arrow there instead of running to the end zone.
export function clipDepth(pts, maxY) {
  const out = [];
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    if (p.y <= maxY) {
      out.push(p);
      continue;
    }
    if (out.length) {
      const a = out[out.length - 1];
      const k = (maxY - a.y) / (p.y - a.y || 1);
      if (k > 0.02) out.push({ x: a.x + (p.x - a.x) * k, y: maxY });
    }
    break;
  }
  return out;
}

const SHORT = { LE: "DE", RE: "DE", LDT: "DT", RDT: "DT", LCB: "CB", RCB: "CB", NB: "NB", FS: "FS", SS: "SS", MIKE: "M", WILL: "W", SAM: "S", DIME: "DB" };

export async function createStage3D(host, style) {
  const canvas = document.createElement("canvas");
  const overlay = document.createElement("canvas");
  host.append(canvas, overlay);
  // ?q=low is the bottom rung a quality scaler would drop to: no shadow
  // maps, no multisampling, 60% of the pixels each way.
  const low = new URLSearchParams(location.search).get("q") === "low";
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: !low, alpha: false, powerPreference: "high-performance" });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = style.toneMapping ?? THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = style.exposure ?? 1;
  renderer.shadowMap.enabled = !low;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(40, 16 / 9, 0.5, 1400);
  camera.up.set(0, 0, 1);
  const U = visionUniforms();
  if (style.vision) {
    U.uVisTint.value.set(style.vision.tint);
    U.uVisAmt.value.set(style.vision.dim, style.vision.desat, 0);
  }
  const small = Math.min(window.innerWidth, window.innerHeight) < 600;

  // The field.
  const fieldCanvas = document.createElement("canvas");
  const texH = small ? 3072 : 4096;
  fieldCanvas.height = texH;
  fieldCanvas.width = Math.round((texH * (TEX.x1 - TEX.x0)) / (TEX.y1 - TEX.y0) / 64) * 64;
  let fieldKey = "";
  const fieldTex = new THREE.CanvasTexture(fieldCanvas);
  fieldTex.colorSpace = THREE.SRGBColorSpace;
  fieldTex.anisotropy = renderer.capabilities.getMaxAnisotropy();
  const fieldMat = patchVision(new THREE.MeshStandardMaterial({ map: fieldTex, roughness: style.turfRoughness ?? 0.94, metalness: 0 }), U);
  const field = new THREE.Mesh(new THREE.PlaneGeometry(TEX.x1 - TEX.x0, TEX.y1 - TEX.y0), fieldMat);
  field.position.set((TEX.x0 + TEX.x1) / 2, (TEX.y0 + TEX.y1) / 2, 0);
  field.receiveShadow = true;
  scene.add(field);

  // Scrimmage and line to gain, laid on the turf like the TV lines.
  const lineGeo = new THREE.PlaneGeometry(1, 1);
  const mkLine = (color, opacity) => {
    const m = new THREE.Mesh(lineGeo, patchVision(new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }), U));
    m.renderOrder = 2;
    scene.add(m);
    return m;
  };
  const losLine = mkLine(style.losColor || "#2f6fe0", style.lineOpacity ?? 0.8);
  const gainLine = mkLine(style.gainColor || "#ffd400", style.lineOpacity ?? 0.85);

  // Players.
  const std = (o) => patchVision(new THREE.MeshStandardMaterial(o), U);
  const numCanvas = document.createElement("canvas");
  numCanvas.width = 1280;
  numCanvas.height = 640;
  const numTex = new THREE.CanvasTexture(numCanvas);
  numTex.colorSpace = THREE.SRGBColorSpace;
  numTex.anisotropy = 4;
  const fm = style.figures || {};
  const mats = {
    body: std({ vertexColors: true, roughness: fm.cloth ?? 0.8, metalness: 0 }),
    helmet: std({ roughness: fm.helmet ?? 0.22, metalness: fm.helmetMetal ?? 0.05, side: THREE.DoubleSide, envMapIntensity: fm.helmetEnv ?? 1 }),
    stripe: std({ roughness: 0.3, metalness: 0 }),
    mask: std({ roughness: 0.45, metalness: 0.3 }),
    skin: std({ roughness: 0.6, metalness: 0 }),
    shoe: std({ roughness: 0.5, metalness: 0 }),
    number: std({ map: numTex, transparent: true, alphaTest: 0.35, roughness: 0.75, polygonOffset: true, polygonOffsetFactor: -1.5, polygonOffsetUnits: -1.5 }),
  };
  const figures = createFigures({ capacity: 22, numbers: !!style.numbers, materials: mats, shadows: true });
  scene.add(figures.group);
  const ghostMat = new THREE.MeshLambertMaterial({ vertexColors: true, transparent: true, depthWrite: true });
  const ghostHelmet = new THREE.MeshLambertMaterial({ transparent: true, opacity: 0.3, side: THREE.DoubleSide });
  const ghosts = createFigures({ capacity: 11, ghost: true, materials: { body: ghostMat, helmet: ghostHelmet, skin: ghostHelmet, shoe: ghostHelmet }, shadows: false });
  ghosts.group.renderOrder = 4;
  scene.add(ghosts.group);
  let numKey = "";

  // The ball.
  const ballScale = style.ballScale ?? 1.6;
  const ball = new THREE.Mesh(footballGeometry(), std({ map: footballTexture(), roughness: 0.5, emissive: 0x3a1c0c, emissiveIntensity: 0.55 }));
  ball.castShadow = true;
  scene.add(ball);
  const streakGeo = new THREE.PlaneGeometry(1, 1);
  streakGeo.translate(-0.5, 0, 0);
  const streak = new THREE.Mesh(streakGeo, new THREE.MeshBasicMaterial({ map: softDisc(64, 0), color: style.streakColor || "#ffffff", transparent: true, opacity: 0.0, depthWrite: false, toneMapped: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide }));
  streak.renderOrder = 6;
  scene.add(streak);

  // Turf art keeps its color in the fog: the QB knows his own routes.
  const art = createTurfArt();
  scene.add(art.mesh);

  const env = await style.environment({ THREE, scene, renderer, U, small: small || low });

  const cam = {};
  const gait = new WeakMap();
  const phaseOf = (p) => {
    let a = gait.get(p);
    if (!a) {
      a = { ph: gaitPhase(p), x: p.x, y: p.y };
      gait.set(p, a);
    }
    const d = Math.hypot(p.x - a.x, p.y - a.y);
    const sp = Math.hypot(p.vx, p.vy);
    if (d < 1.2) a.ph += (d * Math.PI * 2) / (1.5 + sp * 0.13);
    a.x = p.x;
    a.y = p.y;
    return a.ph;
  };
  const sceneState = new WeakMap();
  let W = 1;
  let H = 1;
  let dpr = 1;
  let lastT = 0;
  const v3 = new THREE.Vector3();
  const q = new THREE.Quaternion();
  const yAxis = new THREE.Vector3(0, 1, 0);

  function toScreen(x, y, z) {
    v3.set(x, y, z).project(camera);
    if (v3.z > 1 || v3.z < -1) return null;
    return { x: (v3.x * 0.5 + 0.5) * W, y: (-v3.y * 0.5 + 0.5) * H };
  }

  function render(view) {
    const s = view.state;
    const theme = view.theme;
    const now = view.now;
    const dt = Math.min(0.1, Math.max(0, now - lastT));
    lastT = now;
    const phone = W < 600;

    const fk = `${theme.home.abbr}|${style.id}`;
    if (fk !== fieldKey) {
      fieldKey = fk;
      paintField(fieldCanvas, { palette: style.palette, home: { primary: theme.home.primary, secondary: theme.home.secondary, label: theme.home.label }, endText: style.endText, wear: style.wear });
      fieldTex.needsUpdate = true;
    }
    const nk = `${theme.offense.number}|${theme.offense.outline}|${theme.defense.number}|${theme.defense.outline}`;
    if (style.numbers && nk !== numKey) {
      numKey = nk;
      const sheet = document.createElement("canvas");
      sheet.width = 640;
      sheet.height = 640;
      const g = numCanvas.getContext("2d");
      g.clearRect(0, 0, 1280, 640);
      paintNumberSheet(sheet, theme.offense.number, null);
      g.drawImage(sheet, 0, 0);
      paintNumberSheet(sheet, theme.defense.number, null);
      g.drawImage(sheet, 640, 0);
      numTex.needsUpdate = true;
    }

    // Camera.
    const goal = style.camera(view, W / H, phone);
    easeCam(cam, goal, dt, view.snap || cam.x === undefined);
    camera.fov = cam.fov;
    camera.aspect = W / H;
    camera.position.set(cam.x, cam.y, cam.z);
    camera.lookAt(cam.lx, cam.ly, cam.lz);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();

    // Lines.
    const lw = style.lineWidth ?? 0.22;
    losLine.scale.set(FIELD_WIDTH, lw, 1);
    losLine.position.set(FIELD_WIDTH / 2, s.los, 0.012);
    gainLine.scale.set(FIELD_WIDTH, lw, 1);
    gainLine.position.set(FIELD_WIDTH / 2, s.los + s.togo, 0.014);
    gainLine.visible = s.los + s.togo < 100;

    // Vision.
    const vis = view.vision;
    if (vis) {
      U.uVis.value.set(vis.v.x, vis.v.y, vis.v.angle, 1);
      U.uVisCone.value.set(vis.v.sharp, vis.v.periph);
    } else U.uVis.value.w = 0;

    // Who went to the ground at the whistle.
    let sc = sceneState.get(s);
    if (!sc) {
      sc = { deadAt: null, fallers: null };
      sceneState.set(s, sc);
    }
    if (s.phase === "dead" && !view.replay) {
      if (sc.deadAt === null) {
        sc.deadAt = now;
        sc.fallers = whoFalls(s);
      }
    } else if (s.phase !== "dead") {
      sc.deadAt = null;
      sc.fallers = null;
    }
    const ctx = { state: s, huddle: view.huddle, scale: style.figScale ? style.figScale(phone, view) : 1, phaseOf, fallers: sc.fallers, deadFor: sc.deadAt === null ? 0 : now - sc.deadAt, replay: view.replay };

    const list = [];
    const ghostList = [];
    for (const p of s.offense) list.push({ p, uni: theme.offense });
    for (const p of s.defense) {
      if (vis && p.pos !== "OL" && p.pos !== "QB") {
        const sv = seen(vis.v, p.x, p.y);
        if (sv < 0.2) {
          const m = vis.mem.get(p.id);
          const f = m ? memoryFade(vis.v, m, vis.now) : 0;
          if (f > 0.02) ghostList.push({ p: { ...p, x: m.x, y: m.y, facing: m.facing, vx: 0, vy: 0, trail: null }, uni: GHOST_UNI, alpha: f * 0.42, build: null });
          continue;
        }
      }
      list.push({ p, uni: theme.defense });
    }
    const info = figures.update(list, ctx);
    ghosts.update(ghostList, { ...ctx, phaseOf: () => 0 });

    // Ball.
    const b = s.ball;
    let bx;
    let by;
    let bz;
    let dir = null;
    let flying = false;
    if (b.state === "air" || b.state === "dead") {
      bx = b.x;
      by = b.y;
      bz = Math.max(0.12, b.z);
      if (b.state === "air" && b.T) {
        const el = Math.min(s.t - b.releaseT, b.T);
        const vx = (b.target.x - b.from.x) / b.T;
        const vy = (b.target.y - b.from.y) / b.T;
        const vz = b.vz0 - 10.73 * el;
        dir = [vx, vy, vz];
        flying = true;
      }
    } else {
      const holder = s.carrier ? s.byId[s.carrier] : s.qb;
      const hi = holder && info.get(holder.id);
      if (hi) [bx, by, bz] = hi.ball;
    }
    const hideBall = bx === undefined || (b.state === "dead" && s.result && s.result.kind !== "incomplete");
    ball.visible = !hideBall;
    streak.visible = false;
    if (!hideBall) {
      const bs = 0.31 * ballScale * (ctx.scale || 1) * (flying ? 1 : 0.72);
      ball.scale.setScalar(bs);
      ball.position.set(bx, by, bz);
      if (dir) {
        v3.set(dir[0], dir[1], dir[2]).normalize();
        q.setFromUnitVectors(yAxis, v3);
        ball.quaternion.copy(q);
        // A tight spiral: about nine turns a second around the long axis.
        ball.rotateY(s.t * Math.PI * 2 * 9);
        const sp = Math.hypot(dir[0], dir[1], dir[2]);
        streak.visible = (style.streak ?? 0.3) > 0;
        streak.material.opacity = style.streak ?? 0.3;
        streak.position.set(bx, by, bz);
        const len = Math.min(3.2, sp * 0.085);
        // Lay the streak along the flight, facing the camera.
        const side = new THREE.Vector3().crossVectors(v3, new THREE.Vector3().subVectors(camera.position, ball.position)).normalize();
        const nrm = new THREE.Vector3().crossVectors(v3, side);
        const m = new THREE.Matrix4().makeBasis(v3.clone().multiplyScalar(len), side.multiplyScalar(1.1 * bs), nrm);
        m.setPosition(bx, by, bz);
        streak.matrixAutoUpdate = false;
        streak.matrix.copy(m);
        streak.matrixWorldNeedsUpdate = true;
      } else {
        const holder = s.carrier ? s.byId[s.carrier] : s.qb;
        const f = holder ? holder.facing : Math.PI / 2;
        v3.set(Math.cos(f) * 0.5, Math.sin(f) * 0.5, 0.8).normalize();
        q.setFromUnitVectors(yAxis, v3);
        ball.quaternion.copy(q);
      }
    }

    // Art on the turf.
    art.begin();
    const rs = style.routes || {};
    if (view.routes) {
      for (const rt of view.routes) {
        if (rt.block) continue;
        const color = rt.readNum ? (rs.color ? rs.color(rt) : readColor(rt.readNum)) : rs.other || "#ffffff";
        const pts = clipDepth([{ x: rt.x, y: rt.y + 0.4 }, ...rt.pts], s.los + (rs.reach ?? 21));
        const strong = !!rt.readNum;
        // Every route of the called play: the reads in their badge colors,
        // the rest in white and a little thinner.
        const dash = rt.check ? [0.7, 0.5] : null;
        const w = (rs.width ?? 0.34) * (strong ? 1 : 0.68);
        if (rs.casing) art.line(pts, rs.casing, w + 0.16, rs.casingAlpha ?? 0.35, dash, strong ? 1.25 : 1.0);
        art.line(pts, color, w, (rs.alpha ?? 0.92) * (strong ? 1 : 0.85), dash, strong ? 1.1 : 0.85);
      }
    }
    if ((s.phase === "live" || s.phase === "air") && view.live && vis) {
      // He still knows where his routes go when he isn't looking at them.
      for (const rt of view.knownRoutes || []) {
        if (rt.block || !rt.readNum) continue;
        const r = s.byId[rt.id];
        if (!r || r.status === "blocking" || seen(vis.v, r.x, r.y) >= 1) continue;
        art.line([{ x: rt.x, y: rt.y }, ...rt.pts], readColor(rt.readNum), 0.2, 0.4, [0.5, 0.5]);
      }
    }
    if (s.phase === "air" && !b.throwaway && b.target) art.ring(b.target.x, b.target.y, 0.85, 0.14, style.targetColor || "#ffffff", 0.75);
    if (view.reveal) {
      for (const d of s.defense) {
        const a = d.ai && d.ai.assign;
        if (!a) continue;
        if (a.t === "zone") {
          const z = s.zones && s.zones[a.zone];
          if (!z) continue;
          const deep = z.kind === "deep";
          const col = deep ? "#5aa0ff" : "#ffbe3c";
          art.disc(z.lx, s.los + z.ld, deep ? 6 : 3.6, col, 0.13, 28, deep ? 4 : 2.6);
          art.ring(z.lx, s.los + z.ld, deep ? 6 : 3.6, 0.12, col, 0.75, 40, deep ? 4 : 2.6);
        } else if (a.t === "man" && a.targetId) {
          const r = s.byId[a.targetId];
          if (r) art.line([{ x: d.x, y: d.y }, { x: r.x, y: r.y }], "#ff5a5a", 0.14, 0.85, [0.6, 0.45]);
        } else if (d.rush) art.disc(d.x, d.y, 0.9, "#ff3c3c", 0.35);
      }
    }
    if (view.tele) for (const m of view.tele) art.ring(m.x, m.y, m.r || 1.6, 0.16, m.color || "#ffd84a", 0.95);
    art.end();

    env.update && env.update({ view, cam, camera, dt, now, U });
    renderer.render(scene, camera);

    // Labels.
    const g = overlay.getContext("2d");
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, W, H);
    const presnap = s.phase === "presnap";
    if (!view.huddle && (presnap || s.phase === "live") && view.live) {
      const placed = [];
      const items = [];
      for (const p of s.offense) {
        if (p.pos === "OL" || p.pos === "QB" || !p.readNum) continue;
        if (p.routeKey === "block" && !presnap) continue;
        const hi = info.get(p.id);
        if (!hi) continue;
        const sp = toScreen(hi.head[0], hi.head[1], hi.head[2] + 0.25);
        if (sp) items.push({ p, sp });
      }
      items.sort((a, b2) => b2.sp.y - a.sp.y);
      for (const { p, sp } of items) {
        const dim = vis && seen(vis.v, p.x, p.y) < 1 && view.focusId !== p.id;
        style.label(g, sp.x, sp.y, { num: p.readNum, text: p.label, color: readColor(p.readNum), hot: s.hotId === p.id && presnap, focus: view.focusId === p.id, dim, placed, phone });
      }
    }
    if (view.reveal) {
      for (const d of s.defense) {
        if (d.pos === "DL" || d.pos === "EDGE") continue;
        const hi = info.get(d.id);
        if (!hi) continue;
        const sp = toScreen(hi.head[0], hi.head[1], hi.head[2] + 0.2);
        if (sp) style.roleLabel(g, sp.x, sp.y, SHORT[d.role] || d.role);
      }
    }
    if (view.tele) {
      for (const m of view.tele) {
        if (!m.label) continue;
        const sp = toScreen(m.x, m.y, 2.8);
        if (sp) style.roleLabel(g, sp.x, sp.y, m.label, m.color || "#ffd84a");
      }
    }
  }

  function whoFalls(state) {
    const r = state.result;
    const out = new Set();
    if (!r || r.oob || r.kind === "incomplete" || r.kind === "int" || (r.kind !== "sack" && r.kind !== "complete" && r.kind !== "scramble" && r.kind !== "run")) return out;
    const c = r.kind === "sack" ? state.qb : state.carrier ? state.byId[state.carrier] : null;
    if (!c || c.y >= 100) return out;
    out.add(c.id);
    let best = null;
    let bd = 1.6;
    for (const d of c.side === "O" ? state.defense : state.offense) {
      const dd = Math.hypot(d.x - c.x, d.y - c.y);
      if (dd < bd) {
        bd = dd;
        best = d;
      }
    }
    if (r.by && state.byId[r.by]) out.add(r.by);
    else if (best) out.add(best.id);
    return out;
  }

  return {
    resize(w, h, r) {
      W = w;
      H = h;
      dpr = r;
      renderer.setPixelRatio(low ? r * 0.6 : r);
      renderer.setSize(w, h, false);
      overlay.width = Math.round(w * r);
      overlay.height = Math.round(h * r);
    },
    render,
    dispose() {
      renderer.dispose();
      renderer.forceContextLoss();
    },
    info() {
      const i = renderer.info;
      return { calls: i.render.calls, triangles: i.render.triangles, textures: i.memory.textures, geometries: i.memory.geometries, cam: { ...cam } };
    },
  };
}

export { THREE, safeArea, framePoints, fitShot, softDisc };
