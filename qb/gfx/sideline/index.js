// The dressed sideline: modeled equipment and posed people, three draw
// calls (five while levels crossfade), levels of detail chosen per view inside one budget.
import { THREE, BAKED_SHADOW, CENTER_X, FIELD_WIDTH, dice } from "../render/shared.js";
import { createBatch, createChooser, settle } from "./batch.js";
import { createWardrobe, teamPaint } from "./colors.js";
import { layout, crewSpots, crewDown } from "./layout.js";
import { createMotion, RIG } from "./motion.js";
import { contactMaterial, createTable, peopleMaterial, propMaterial } from "./materials.js";

export { loadSideline } from "./load.js";

// An item takes full or middle detail above its `near` or `mid`, in
// pixels per yard on a 720-line picture.
const BUDGET = 78000;
const LOD0_KEPT = new Set(["bench", "tripodcam", "camcart"]);
// Front rows and the far end line keep full detail for low replay shots.
const keepsDetail = (p) => p.look.kind === "coach" || p.look.kind === "chains" || (Math.max(-p.x, p.x - FIELD_WIDTH) < 6.5 && p.y < 100) || p.y > 110;
const ROUGH = { skin: 0.55, top: 0.82, pants: 0.7, hair: 0.75, shoes: 0.5, hat: 0.8, white: 0.45, dark: 0.45, top2: 0.85, top3: 0.8, trim: 0.8, ptrim: 0.65, socks: 0.9, helmet: 0.3, stripe: 0.3, mask: 0.4, sleeve: 0.75, glove: 0.6, helmet2: 0.3, orange: 0.4 };
const GREYS = [[0.06, 0.062, 0.068], [0.25, 0.25, 0.26], [0.04, 0.04, 0.045]];

function place(it, x, y, z = 0) {
  const c = Math.cos(it.yaw), s = Math.sin(it.yaw), k = it.k || 1;
  return [it.x + (c * x - s * y) * k, it.y + (s * x + c * y) * k, (it.z || 0) + z * k];
}

export function createSideline({ light, theme, snap, loaded }) {
  const { props, palette, blob, figs, slots, maps } = loaded;
  const group = new THREE.Group();
  group.name = "sideline";
  const plan = layout(snap, dice(41));
  const time = { value: 0 };

  // ---- equipment
  const NP = palette.length, propPal = createTable(NP * 3, 2);
  const fades = createTable(plan.props.length);
  const kit = plan.props.map((p, id) => {
    const m = props[p.name];
    if (!m) throw new Error(`no sideline prop ${p.name}`);
    const b = m.box, half = [(b[3] - b[0]) / 2, (b[4] - b[1]) / 2, (b[5] - b[2]) / 2];
    const r = Math.hypot(...half);
    const size = Math.min(1.6, Math.max(0.6, Math.sqrt(r)));
    // Clutter behind the benches is never seen close, so it starts at
    // middle detail.
    const back = Math.max(-p.x, p.x - FIELD_WIDTH) > 8.5 && !p.big && !LOD0_KEPT.has(p.name);
    return {
      ...p, id, model: m, lods: back ? [m.lods[1], m.lods[1], m.lods[2]] : m.lods, level: 1, from: -1,
      at: new THREE.Sphere(new THREE.Vector3(...place(p, (b[0] + b[3]) / 2, (b[1] + b[4]) / 2, (b[2] + b[5]) / 2)), r),
      near: 65, mid: 14, bias: p.big || p.keep ? 4 : size * 1.3,
      cut: p.big || p.keep ? 0 : p.small || r < 0.4 ? 9 : r < 0.8 ? 4 : 0,
    };
  });
  const kitBatch = createBatch(kit, { aPal: [Uint16Array, 2], aUv: [Uint16Array, 2, true], aSurf: [Uint8Array, 4, true] }, (it, src, i, v, o, l) => {
    const S = src.surf, a = i * 4;
    o.aPal[v * 2] = S[a] + (palette[S[a]].slot ? it.team * NP : 0); o.aPal[v * 2 + 1] = it.id * 4 + l;
    o.aUv[v * 2] = src.uv[i * 2]; o.aUv[v * 2 + 1] = src.uv[i * 2 + 1];
    o.aSurf[v * 4] = S[a + 1]; o.aSurf[v * 4 + 1] = S[a + 2]; o.aSurf[v * 4 + 2] = S[a + 3]; o.aSurf[v * 4 + 3] = src.anim[i];
  }, BUDGET + 4000);

  // ---- people
  const names = Object.keys(slots).sort((a, b) => slots[a] - slots[b]), NS = names.length;
  const menPal = createTable(NS * plan.people.length), rig = createTable(plan.people.length, RIG);
  let ball = [snap.ballX ?? CENTER_X, snap.los + 4];
  const gaze = (it) => {
    const d = Math.atan2(ball[1] - it.y, ball[0] - it.x) - it.yaw;
    it.gaze = it.watch ? Math.max(-0.5, Math.min(0.5, Math.atan2(Math.sin(d), Math.cos(d)))) : 0;
  };
  const men = plan.people.map((p, id) => {
    const f = figs[p.fig];
    if (!f) throw new Error(`no sideline figure ${p.fig}`);
    const small = p.fig === "helmet";
    const it = { ...p, id, f, k: p.k * f.k, lods: null, level: 1, from: -1, near: 75, mid: 11, bias: small ? 0.5 : 1.2, cut: small ? 10 : 0 };
    const mid = f.lod(1);
    it.lods = [keepsDetail(p) && !small ? f.lod(0) : mid, mid, f.lod(2)];
    it.at = new THREE.Sphere(new THREE.Vector3(it.x, it.y, it.z + (small ? 0.15 : 1)), small ? 0.4 : 1.7);
    gaze(it);
    return it;
  });
  const motion = createMotion(men, rig, place);
  const animate = (list) => { for (const it of list) if (it.fig !== "helmet") motion.pose(it, time.value); motion.done(); };
  animate(men);
  const menBatch = createBatch(men, { aWho: [Uint16Array, 3], aUv: [Uint16Array, 2, true], aShade: [Uint8Array, 1, true], aRig: [Uint8Array, 4, true] }, (it, src, i, v, o, l) => {
    const S = src.surf, a = i * 4;
    o.aWho[v * 3] = it.id * NS + S[a]; o.aWho[v * 3 + 1] = it.id * NS + S[a + 1]; o.aWho[v * 3 + 2] = it.id * 4 + l;
    o.aUv[v * 2] = src.uv[i * 2]; o.aUv[v * 2 + 1] = src.uv[i * 2 + 1];
    const low = it.z ? 1 : 0.78 + 0.22 * Math.min(1, Math.max(0, src.pos[i * 3 + 2] / 0.8));
    o.aShade[v] = Math.round(S[a + 2] * low);
    for (let c = 0; c < 4; c++) o.aRig[v * 4 + c] = src.rig[a + c];
  }, BUDGET + 4000);

  function setTheme(t) {
    const tints = [teamPaint(t.home), teamPaint(t.away), GREYS];
    tints.forEach((tint, k) => palette.forEach((e, i) => {
      if (k && !e.slot) return;
      propPal.set(k * NP + i, ...(e.slot ? tint[e.slot - 1] : e.color), Math.max(0.05, e.rough), e.metal, e.glow, 0, 0);
    }));
    const dress = createWardrobe(t);
    for (const it of men) {
      const c = dress(it.look, it.f);
      names.forEach((n, i) => menPal.set(it.id * NS + i, ...(c[n] || c.top), ROUGH[n] || 0.8));
    }
  }
  setTheme(theme);

  // ---- contact shading
  const P = [], U = [], K = [], I = [];
  const quad = (it, x0, y0, x1, y1, uv, k) => {
    const n = (it.quad = P.length / 3);
    for (const [x, y, u, v] of [[x0, y0, uv[0], uv[1]], [x1, y0, uv[2], uv[1]], [x1, y1, uv[2], uv[3]], [x0, y1, uv[0], uv[3]]]) {
      const w = place(it, x, y);
      P.push(w[0], w[1], 0.01); U.push(u, v); K.push(k);
    }
    I.push(n, n + 1, n + 2, n, n + 2, n + 3);
  };
  for (const it of kit) {
    const s = it.model.shadow;
    if (s && !it.z) quad(it, s[0], s[1], s[2], s[3], s.slice(4), it.off ? 0 : 1.5);
  }
  for (const it of men) {
    if (it.z || it.fig === "p_bike") continue;
    const low = it.f.hip[2] < 0.8, [hx, hy] = it.f.hip, rx = low ? 1.05 : 0.75, ry = low ? 0.85 : 0.8;
    const cx = hx + (low ? 0.15 : 0);
    quad(it, cx - rx, hy - ry, cx + rx, hy + ry, blob, low ? 0.95 : 0.8);
  }
  const cg = new THREE.BufferGeometry();
  cg.setAttribute("position", new THREE.Float32BufferAttribute(P, 3));
  cg.setAttribute("uv", new THREE.Float32BufferAttribute(U, 2));
  cg.setAttribute("aK", new THREE.Float32BufferAttribute(K, 1));
  cg.setIndex(I);
  const contact = new THREE.Mesh(cg, contactMaterial(light, maps));
  contact.name = "sideline contact";
  contact.renderOrder = 1; // over the turf's blended blades

  // ---- choosing what to draw
  const items = [...kit, ...men];
  const chooser = createChooser(items, BUDGET);
  const batches = [kitBatch, menBatch];
  const passes = [];
  let driven = null; // the camera update() was given
  const write = () => {
    batches.forEach((b) => b.write());
    // Idle passes leave the frame when levels are chosen ahead of drawing.
    for (const [o, b] of passes) o.visible = !driven || b.faded > 0;
  };
  // `pinPeople` and `pinProps` hold every person or prop at one level, for inspection.
  const api = { group, setTheme, pinPeople: null, pinProps: null };
  let stale = true, again = false, mode = "", drawnAt = 0, fading = false;
  const everyone = () => { chooser.all(1); write(); stale = true; fading = false; };
  everyone();
  const last = new THREE.Matrix4(), now = new THREE.Matrix4(), eye = new THREE.Vector3(), dirNow = new THREE.Vector3(), dirWas = new THREE.Vector3();
  const pin = (list, l) => { if (l !== null) for (const it of list) if (it.want >= 0) it.want = l; };
  const select = (camera, early) => {
    // The shadow bake looks through an orthographic camera and sees all.
    if (!camera.isPerspectiveCamera) { if (!stale) everyone(); return; }
    now.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    const dt = time.value - drawnAt;
    drawnAt = time.value;
    const key = `${api.pinPeople},${api.pinProps},${chooser.budget}`;
    const moved = stale || again || key !== mode || !now.equals(last);
    if (!moved && !fading) return;
    // Levels crossfade while the clock runs and the camera travels; on a
    // cut, or when nothing advances, they change at once.
    camera.getWorldDirection(dirNow);
    const jumped = eye.distanceTo(camera.position) > 4 || dirWas.dot(dirNow) < 0.8;
    const smooth = (early || !driven) && !stale && !jumped && dt > 0 && dt < 0.25 && key === mode;
    eye.copy(camera.position); dirWas.copy(dirNow);
    if (moved) {
      mode = key;
      again = false;
      last.copy(now);
      chooser.choose(camera);
      pin(men, api.pinPeople); pin(kit, api.pinProps);
    }
    let changed = stale;
    stale = false;
    fading = false;
    // A paused frame holds the crossfade where it is.
    const hold = dt === 0 && !moved;
    for (const it of items) {
      if (!(hold && it.from >= 0) && settle(it, dt, smooth)) changed = true;
      if (it.from >= 0) { fading = true; if (it.model) fades.set(it.id, it.fade, it.from, 0, 0); else motion.fade(it); }
    }
    if (fading) motion.done();
    if (changed) write();
  };
  const mesh = (g, m, name, order) => {
    const o = new THREE.Mesh(g, m);
    o.name = name;
    o.frustumCulled = false;
    o.receiveShadow = true;
    o.renderOrder = order;
    group.add(o);
    return o;
  };
  group.add(contact);
  for (const [b, make, name] of [
    [kitBatch, (f) => propMaterial(light, maps, propPal, time, f ? fades : null), "sideline props"],
    [menBatch, (f) => peopleMaterial(light, maps, menPal, rig, f), "sideline people"],
  ]) {
    const o = mesh(b.geometry, make(false), name, 2.8);
    o.onBeforeRender = (r, s, c) => select(c, false);
    o.layers.enable(BAKED_SHADOW);
    // Fading parts draw after both main meshes, once levels are chosen.
    passes.push([mesh(b.fading, make(true), `${name} (changing level)`, 2.81), b]);
  }

  let crew = plan.crew;
  const nearPost = kit.find((it) => it.name === "post_s");
  return Object.assign(api, {
    // Leaves the near goal post out of the picture, or brings it back.
    hideNearPost(on) {
      if (!nearPost || !!nearPost.away === on) return;
      nearPost.away = on;
      again = true;
      const q = nearPost.quad;
      if (q !== undefined) { cg.attributes.aK.array.fill(on ? 0 : 1.5, q, q + 4); cg.attributes.aK.needsUpdate = true; }
    },
    // Moves the chain crew to another snap. Bake the shade again after.
    setSnap(next) {
      const to = crewSpots(next), down = crewDown(next), shade = cg.attributes.position.array;
      ball = [next.ballX ?? CENTER_X, next.los + 4];
      for (const it of items) {
        if (it.down) {
          // Only the down box in use shades the ground.
          it.off = it.down !== down;
          if (it.quad !== undefined) { cg.attributes.aK.array.fill(it.off ? 0 : 1.5, it.quad, it.quad + 4); cg.attributes.aK.needsUpdate = true; }
        }
        if (it.post !== undefined) {
          const dy = to[it.post][1] - crew[it.post][1];
          if (dy) {
            it.y += dy; it.at.center.y += dy;
            (it.model ? kitBatch : menBatch).slide(it, dy);
            if (it.quad !== undefined) for (let i = 0; i < 4; i++) shade[(it.quad + i) * 3 + 1] += dy;
            if (!it.model) motion.seat(it);
          }
        }
        if (it.f) gaze(it);
      }
      crew = to;
      cg.attributes.position.needsUpdate = true;
      animate(men);
      stale = true;
    },
    // Upright cylinders around what stands here, for keeping cameras clear.
    obstacles() {
      const out = [];
      for (const it of kit) {
        if (it.big || it.off) continue; // goal posts are known to the cameras
        const b = it.model.box, h = (it.z || 0) + b[5], w = b[3] - b[0], d = b[4] - b[1];
        if (h < 0.6) continue;
        const long = Math.max(w, d), r = Math.max(0.3, Math.min(w, d) / 2), n = Math.min(6, Math.max(1, Math.round(long / (r * 1.6))));
        for (let i = 0; i < n; i++) {
          const k = n > 1 ? (i / (n - 1) - 0.5) * (long - r * 2) : 0;
          const c = place(it, (b[0] + b[3]) / 2 + (w > d ? k : 0), (b[1] + b[4]) / 2 + (w > d ? 0 : k));
          out.push({ x: c[0], y: c[1], r: Math.max(r, n > 1 ? (long - r * 2) / (n - 1) * 0.7 : long / 2), h: h + 0.1 });
        }
      }
      for (const it of men) if (it.fig !== "helmet") out.push({ x: it.x, y: it.y, r: 0.5, h: it.z + it.f.head[2] * it.k + 0.3 });
      return out;
    },
    update(t, camera) {
      if (t !== time.value) { time.value = t; animate(men); }
      if (!camera) return;
      if (driven !== camera) { driven = camera; for (const [o, b] of passes) o.visible = b.faded > 0; }
      camera.updateMatrixWorld();
      select(camera, true);
    },
    chooser, items,
    stats() {
      const lv = (list) => [0, 1, 2].map((l) => list.filter((i) => i.level === l).length);
      return {
        triangles: batches.reduce((s, b) => s + b.drawn, I.length / 3),
        props: kitBatch.drawn, people: menBatch.drawn,
        draws: 1 + batches.filter((b) => b.drawn > b.faded).length + batches.filter((b) => b.faded).length,
        propLevels: lv(kit), peopleLevels: lv(men),
        placed: { props: kit.length, people: men.filter((m) => m.fig !== "helmet").length },
        vertices: kitBatch.vertices + menBatch.vertices,
      };
    },
    dispose() {
      for (const o of group.children) { o.geometry.dispose(); o.material.dispose(); }
      for (const t of [propPal, menPal, rig, fades]) t.tex.dispose();
      group.removeFromParent();
    },
  });
}
