// The dressed sideline: modeled equipment and skinned people, three or
// four draw calls (two more while levels crossfade), levels of detail
// chosen per view inside one budget.
import { THREE, BAKED_SHADOW, CENTER_X, FIELD_WIDTH, dice } from "../render/shared.js";
import { createBatch, createChooser, settle } from "./batch.js";
import { createWardrobe, teamPaint, teamSeed } from "./colors.js";
import { weatherInputs } from "../weather/inputs.js";
import { layout, crewSpots, crewDown } from "./layout.js";
import { createMotion, traitsOf } from "./motion.js";
import { createWatch } from "./watch.js";
import { restOf, homeOf } from "./gait.js";
import { createSkinBatch, casterGeometry, RIG, RUNS } from "./skin.js";
import { createShade, bodyCaster, limb } from "./shade.js";
import { createCart, cartHome, parkCart, cutCart, shiftCart, driveCart, cartAt } from "./cart.js";
import { contactMaterial, createTable, peopleMaterial, propMaterial } from "./materials.js";

export { loadSideline } from "./load.js";

// An item takes full or middle detail above its `near` or `mid`, in
// pixels per yard on a 720-line picture.
const BUDGET = 78000;
// Per quality level: share of the budget, how much nearer detail starts,
// and how long people between poses wait.
const GRADES = [[1, 1, 1], [0.72, 1.3, 1.5], [0.5, 1.8, 2.5]];
const LOD0_KEPT = new Set(["bench", "tripodcam", "camcart"]);
// Front rows and the far end line keep full detail for low replay shots.
const keepsDetail = (p) => p.look.kind === "coach" || p.look.kind === "chains" || !!p.lane || (Math.max(-p.x, p.x - FIELD_WIDTH) < 6.5 && p.y < 100) || p.y > 110;
const ROUGH = { skin: 0.55, top: 0.82, pants: 0.7, hair: 0.75, shoes: 0.5, hat: 0.8, white: 0.45, dark: 0.45, top2: 0.85, top3: 0.8, trim: 0.8, ptrim: 0.65, socks: 0.9, helmet: 0.3, stripe: 0.3, mask: 0.4, sleeve: 0.75, glove: 0.6, helmet2: 0.3, orange: 0.4 };
const LIMBS = new Set(["arm_l", "arm_r", "hand"]);
const GREYS = [[0.06, 0.062, 0.068], [0.25, 0.25, 0.26], [0.04, 0.04, 0.045]];

function place(it, x, y, z = 0) {
  const c = Math.cos(it.yaw), s = Math.sin(it.yaw), k = it.k || 1;
  return [it.x + (c * x - s * y) * k, it.y + (s * x + c * y) * k, (it.z || 0) + z * k];
}

export function createSideline({ light, theme, snap, loaded }) {
  const { props, palette, blob, figs, skins, slots, maps } = loaded;
  const group = new THREE.Group();
  group.name = "sideline";
  const wx = weatherInputs(light).kind, weather = wx === "rain" || wx === "snow" ? wx : theme.weather;
  const plan = layout(snap, dice(41), { seeds: [teamSeed(theme.homeKey || theme.home.abbr), teamSeed(theme.awayKey || theme.away.abbr)], weather });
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
      ...p, id, model: m, ownShade: p.post !== undefined || !!p.track, lods: back ? [m.lods[1], m.lods[1], m.lods[2]] : m.lods, level: 1, from: -1,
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
  const menPal = createTable(NS * plan.people.length), rig = createTable(plan.people.length, RIG), runs = createTable(RUNS);
  const ROOM = 32;
  const shade = createShade(light, ROOM);
  const men = plan.people.map((p, id) => {
    const f = figs[p.fig];
    if (!f) throw new Error(`no sideline figure ${p.fig}`);
    const small = !f.body;
    const it = { ...p, id, f, pal: id * NS, k: p.k * f.k, lods: null, level: 1, from: -1, near: 75, mid: 11, bias: small ? 0.5 : 1.2, cut: small ? 10 : 0, scale: 0 };
    const mid = f.meshes[1];
    it.lods = [keepsDetail(p) && !small ? f.meshes[0] : mid, mid, f.meshes[2]];
    it.at = new THREE.Sphere(new THREE.Vector3(it.x, it.y, it.z + (small ? 0.15 : 1)), small ? 0.4 : p.lane ? 2.4 : 1.7);
    if (p.post !== undefined) { it.caster = shade.add(); it.joints = new Float32Array(63); }
    return it;
  });
  // Those who walk or turn on their feet carry their own shade too.
  let room = ROOM - shade.casters.length;
  for (const key of ["lane", "pivot"]) for (const it of men) {
    if (!it[key]) continue;
    if (room > 0 && it.f.body && traitsOf(it.f).stand) { room--; it.caster = shade.add(); it.joints = new Float32Array(63); }
    else it[key] = null;
  }
  // The stick each of the crew holds throws its shadow with them.
  const stick = new Float64Array(16);
  const cast = (it) => {
    if (it.post === undefined) { bodyCaster(it.caster, it.joints, it.frame, it.k, it.look.kind === "player" ? 1.2 : 1); return; }
    const [x, y] = crew[it.post], top = it.post === 1 ? 2.75 : 2.62;
    stick[0] = stick[4] = stick[8] = stick[12] = x;
    stick[1] = stick[5] = y; stick[9] = y - 0.1; stick[13] = y + 0.1;
    stick[3] = stick[7] = 0.03; stick[6] = top - 0.3;
    stick[10] = stick[14] = top - 0.2; stick[11] = stick[15] = 0.17;
    bodyCaster(it.caster, it.joints, it.frame, it.k, 1, stick);
  };
  // Carts that roll with the play carry their operator and their shade.
  const carts = kit.filter((it) => it.track).map((it) => {
    const rider = men.find((m) => m.rides && m.rides.track === it.track);
    return { it, rider, off: rider.y - it.y, caster: shade.add(), c: createCart(it.track) };
  });
  // Deck, rails, camera and operator, in the cart's frame.
  const CART = [[-0.55, -1, 0.35, 0.4, -0.55, 1, 0.35, 0.4], [0, -1.05, 0.35, 0.4, 0, 1.05, 0.35, 0.4], [0.55, -1, 0.35, 0.4, 0.55, 1, 0.35, 0.4],
    [0.1, 0, 0.6, 0.12, 0.1, 0, 1.9, 0.1], [-0.1, -0.2, 2.15, 0.22, 1.3, -0.2, 2.15, 0.16],
    [-0.64, -0.2, 0.7, 0.14, -0.64, -0.2, 1.5, 0.17], [-0.64, -0.2, 1.5, 0.19, -0.55, -0.2, 2.0, 0.2], [-0.5, -0.2, 2.2, 0.13, -0.5, -0.2, 2.3, 0.12],
    [-0.6, -0.4, 1.9, 0.07, -0.15, -0.3, 1.9, 0.06],
    [-0.85, -1.3, 1.3, 0.05, -0.85, 1.3, 1.3, 0.05], [0.85, -1.3, 1.3, 0.05, 0.85, 1.3, 1.3, 0.05], [-0.8, 1.35, 1.3, 0.05, 0.8, 1.35, 1.3, 0.05], [-0.8, -1.35, 1.3, 0.05, 0.8, -1.35, 1.3, 0.05]];
  const roll = (k, s) => {
    const { it, rider, caster } = k, y = k.c.y + s, dy = y - it.y;
    if (Math.abs(dy) < 1e-5 && caster.n) return;
    it.y = y; it.at.center.y += dy;
    kitBatch.slide(it, dy);
    if (it.quad !== undefined) {
      const a = cg.attributes.position;
      for (let i = 0; i < 4; i++) a.array[(it.quad + i) * 3 + 1] += dy;
      a.needsUpdate = true;
    }
    rider.y = rider.at.center.y = y + k.off;
    rider.posedAt = -1e9;
    const w = Math.cos(it.yaw) < 0 ? -1 : 1;
    caster.n = 0; caster.x = it.x; caster.y = y;
    for (const q of CART) limb(caster, it.x + w * q[0], y + w * q[1], q[2], q[3], it.x + w * q[4], y + w * q[5], q[6], q[7]);
  };
  let crew = plan.crew, spot = snap;
  const watch = createWatch(), S = watch.state;
  const motion = createMotion(men, rig, cast, watch);
  const watchBall = (s) => {
    motion.settle(s.ballX ?? CENTER_X, s.los + 4, s.los);
    if (!S.on) for (const k of carts) parkCart(k.c, cartHome(k.c, s.los), S.clock);
  };
  watchBall(snap);
  let grade = 0;
  // Everyone in view moves; those far off are posed less often.
  const animate = (all) => {
    const t = S.clock, slow = GRADES[grade][2];
    for (const it of men) {
      if (!it.traits) continue;
      if (it.lane) it.caster.on = !it.away;
      if (!all) {
        if (it.level < 0) {
          // Out of view, only a shadow that may reach into it.
          if (!it.caster) continue;
          if (it.walker && !near(it)) { if (it.lane) it.caster.on = false; continue; }
        }
        let every = (it.scale > 60 ? 0 : it.scale > 25 ? 1 / 30 : it.scale > 10 ? 1 / 15 : 1 / 8) * slow;
        // Steps and cheers want more frames than breathing does.
        if ((it.gait && it.gait.busy) || it.mood) every = Math.min(every, it.scale > 10 ? 1 / 30 : 1 / 15);
        const gap = t - it.posedAt;
        if (gap >= 0 && gap < every * (0.85 + 0.3 * ((it.id * 0.618) % 1))) continue;
      }
      motion.pose(it, t);
    }
    motion.done();
  };
  const view = new THREE.Frustum(), reach = new THREE.Sphere(new THREE.Vector3(), 5);
  const near = (it) => { reach.center.set(it.x, it.y, 0); return view.intersectsSphere(reach); };
  animate(true);
  const menBatch = createSkinBatch(men, runs, BUDGET + 4000);

  function setTheme(t) {
    const tints = [teamPaint(t.home, true), teamPaint(t.away, true), GREYS];
    tints.forEach((tint, k) => palette.forEach((e, i) => {
      if (k && !e.slot) return;
      propPal.set(k * NP + i, ...(e.slot ? tint[e.slot - 1] : e.color), Math.max(0.05, e.rough), e.metal, e.glow, 0, 0);
    }));
    const dress = createWardrobe(t, wx === "rain" || wx === "snow" ? wx : t.weather);
    for (const it of men) {
      const c = dress(it.look, it.f);
      names.forEach((n, i) => menPal.set(it.id * NS + i, ...(c[n] || (LIMBS.has(n) ? c.skin : c.top)), (c[n] === c.skin || (LIMBS.has(n) && !c[n]) ? ROUGH.skin : ROUGH[n]) || 0.8));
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
    if (it.z || it.fig === "p_bike" || it.caster) continue;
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
  for (const k of carts) roll(k, k.c.s);
  // `edge` is how far the carts have driven, in play `drove`. Back from a
  // replay to that play's end, they carry on from `edge`, `ahead` of the
  // clock until the play is over.
  let edge = -1e9, wasReplay = false, wasPhase = "", drove = 0, ahead = 0;
  const drive = () => {
    let t = S.replay ? S.clock : S.clock + ahead;
    const id = S.play ? S.play.id : 0;
    if (wasReplay && !S.replay) {
      t = S.clock; ahead = 0;
      if (t < edge && S.dead && id && id === drove) { ahead = edge - t; t = edge; }
      else if (t < edge) { for (const k of carts) cutCart(k.c, t); edge = t; }
    } else if (ahead && !S.replay && id !== drove) {
      for (const k of carts) shiftCart(k.c, -ahead);
      t = edge = S.clock; ahead = 0;
    }
    const next = !S.replay && S.phase === "presnap" && (wasReplay || wasPhase !== "presnap");
    wasReplay = S.replay; wasPhase = S.phase;
    for (const k of carts) {
      const c = k.c, home = cartHome(c, S.los);
      // Between snaps a cart is found where the next play wants it.
      if (next && S.jump) parkCart(c, home, t);
      else if (next) { c.goal = home; c.going = true; }
      roll(k, t >= edge ? driveCart(c, t, S) : (c.s = cartAt(c, t)));
    }
    if (t >= edge || (next && S.jump)) { edge = t; drove = id; }
  };

  // ---- choosing what to draw
  const items = [...kit, ...men];
  const chooser = createChooser(items, BUDGET);
  const batches = [kitBatch, menBatch];
  const passes = [];
  let driven = null; // the camera update() was given
  let shadeDue = true;
  const write = () => {
    batches.forEach((b) => b.write());
    // Idle passes leave the frame when levels are chosen ahead of drawing.
    for (const [o, b] of passes) o.visible = !driven || b.faded > 0;
  };
  // `pinPeople` and `pinProps` hold every person or prop at one level, for inspection.
  // `ownShade`: what moves with the snap shades itself, so setSnap() needs no new bake.
  const api = { group, setTheme, pinPeople: null, pinProps: null, ownShade: true };
  let watched = false, jumped = false, began = false, roamed = false;
  let stale = true, again = false, mode = "", drawnAt = 0, fading = false, baking = false;
  const everyone = () => { chooser.all(1); kitBatch.write(true); menBatch.write(); stale = baking = true; fading = false; };
  everyone();
  const last = new THREE.Matrix4(), now = new THREE.Matrix4(), eye = new THREE.Vector3(), dirNow = new THREE.Vector3(), dirWas = new THREE.Vector3();
  const pin = (list, l) => { if (l !== null) for (const it of list) if (it.want >= 0) it.want = l; };
  const select = (camera, early) => {
    // The shadow bake looks through an orthographic camera and sees all.
    if (!camera.isPerspectiveCamera) { if (!baking) everyone(); return; }
    baking = false;
    now.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    const dt = time.value - drawnAt;
    drawnAt = time.value;
    const key = `${api.pinPeople},${api.pinProps},${chooser.budget},${grade}`;
    const turned = stale || again || key !== mode || !now.equals(last), moved = turned || roamed;
    if (!moved && !fading) return;
    roamed = false;
    if (moved) shadeDue = true;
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
      view.setFromProjectionMatrix(now);
      for (const it of movers) {
        it.choseAt = camera.position.distanceTo(it.at.center);
        // A lens that comes right up to a walker looks past them.
        it.away = tooNear(it, camera.position);
        if (it.rides) continue;
        if (it.track) { it.cart.caster.on = !it.away; continue; }
        it.caster.on = !it.away;
        // Shade left where a walker was while out of view catches up.
        if (it.lane && it.caster.on && Math.hypot(it.caster.x - it.x, it.caster.y - it.y) > 0.5) {
          if (near(it)) { motion.pose(it, S.clock); motion.done(); } else it.caster.on = false;
        }
      }
      chooser.choose(camera);
      pin(men, api.pinPeople); pin(kit, api.pinProps);
    }
    let changed = stale;
    stale = false;
    fading = false;
    // A paused frame holds the crossfade where it is.
    const hold = dt === 0 && !moved;
    let woke = false;
    for (const it of items) {
      const was = it.level;
      // Under a still camera only the walker who moved changes level.
      if (!(hold && it.from >= 0) && settle(it, dt, smooth && (turned || it.from >= 0 || !!it.lane || !!it.track || !!it.rides))) changed = true;
      if (it.traits && was < 0 && it.level >= 0 && it.posedAt !== S.clock) { motion.pose(it, S.clock); woke = true; }
      if (it.from >= 0) { fading = true; if (it.model) fades.set(it.id, it.fade, it.from, 0, 0); else motion.fade(it); }
    }
    if (fading || woke) motion.done();
    if (changed) write();
  };
  const movers = [...motion.walkers, ...carts.flatMap((k) => { k.it.cart = k.rider.cart = k; return [k.it, k.rider]; })];
  const tooNear = (it, p) => (it.cart ? p.z < 4 && Math.hypot(p.x - it.cart.it.x, p.y - it.cart.it.y) < 2.6 : !!it.lane && p.z < 3.2 && Math.hypot(p.x - it.x, p.y - it.y) < 1.8);
  // Whether a walker has come into view, left it, or grown or shrunk in it.
  const roams = (it, p) => {
    if (!it.lane && !it.cart) return false;
    if (tooNear(it, p) !== !!it.away) return true;
    if (it.away) return false;
    if (view.intersectsSphere(it.at) !== it.want >= 0) return true;
    return it.want >= 0 && Math.abs(p.distanceTo(it.at.center) / it.choseAt - 1) > 0.25;
  };
  const layShade = (camera) => { if (shadeDue) { shade.draw(camera); shadeDue = false; } };
  const mesh = (g, m, name, order) => {
    const o = new THREE.Mesh(g, m);
    o.name = name;
    o.frustumCulled = false;
    o.receiveShadow = true;
    o.renderOrder = order;
    group.add(o);
    return o;
  };
  group.add(contact, shade.mesh);
  shade.mesh.onBeforeRender = (r, s, c) => { if (!driven && c.isPerspectiveCamera) { shadeDue = true; layShade(c); } };
  const skinMaps = { mesh: skins.tex, runs: runs.tex };
  for (const [b, make, name] of [
    [kitBatch, (f) => propMaterial(light, maps, propPal, time, f ? fades : null), "sideline props"],
    [menBatch, (f) => peopleMaterial(light, maps, menPal, rig, f, skinMaps), "sideline people"],
  ]) {
    const o = mesh(b.geometry, make(false), name, 2.8);
    o.onBeforeRender = (r, s, c) => select(c, false);
    if (b === kitBatch) o.layers.enable(BAKED_SHADOW);
    // Fading parts draw after both main meshes, once levels are chosen.
    passes.push([mesh(b.fading, make(true), `${name} (changing level)`, 2.81), b]);
  }

  // Those who stay put throw their shade into the stadium's bake.
  if (!shade.relit) {
    const still = new THREE.Mesh(casterGeometry(men.filter((it) => !it.caster && !it.cart)), new THREE.MeshBasicMaterial());
    still.name = "sideline people (baked shade)";
    still.layers.set(BAKED_SHADOW);
    still.onBeforeRender = (r, s, c) => select(c, false);
    group.add(still);
  }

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
    // Moves the chain crew to another snap. Their shade comes along.
    setSnap(next) {
      const to = crewSpots(next), down = crewDown(next), under = cg.attributes.position.array;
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
            if (it.model) kitBatch.slide(it, dy);
            if (it.quad !== undefined) for (let i = 0; i < 4; i++) under[(it.quad + i) * 3 + 1] += dy;
          }
        }
      }
      crew = to; spot = next;
      cg.attributes.position.needsUpdate = true;
      if (S.on) {
        // The play goes on around them: only the crew has moved.
        for (const it of men) if (it.post !== undefined) motion.pose(it, S.clock);
        motion.done();
      } else { watchBall(next); for (const k of carts) roll(k, k.c.s); animate(true); }
      stale = shadeDue = true;
    },
    // What the play is doing this frame (see stadium/link.js).
    watch(L) {
      watch.watch(L);
      watched = true;
      if (S.jump) jumped = true;
    },
    quality(level) {
      const g = Math.max(0, Math.min(2, level | 0));
      if (g === grade) return;
      grade = g;
      chooser.budget = BUDGET * GRADES[g][0];
      chooser.reach = GRADES[g][1];
      shade.quality(g);
      shadeDue = true;
    },
    // Upright cylinders around what stands here, for keeping cameras clear.
    obstacles() {
      const out = [];
      for (const it of kit) {
        if (it.big || it.off) continue; // goal posts are known to the cameras
        const b = it.model.box, h = (it.z || 0) + b[5], w = b[3] - b[0], d = b[4] - b[1];
        if (h < 0.6) continue;
        if (it.cart) {
          // The whole of a cart's track, end to end.
          const c = it.cart.c, n = Math.max(1, Math.ceil(c.len / 1.75));
          for (let i = 0; i <= n; i++) out.push({ x: c.x, y: c.y + (c.len * i) / n, r: 1.3, h: h + 0.1 });
          continue;
        }
        const long = Math.max(w, d), r = Math.max(0.3, Math.min(w, d) / 2), n = Math.min(6, Math.max(1, Math.round(long / (r * 1.6))));
        for (let i = 0; i < n; i++) {
          const k = n > 1 ? (i / (n - 1) - 0.5) * (long - r * 2) : 0;
          const c = place(it, (b[0] + b[3]) / 2 + (w > d ? k : 0), (b[1] + b[4]) / 2 + (w > d ? 0 : k));
          out.push({ x: c[0], y: c[1], r: Math.max(r, n > 1 ? (long - r * 2) / (n - 1) * 0.7 : long / 2), h: h + 0.1 });
        }
      }
      for (const it of men) {
        if (it.fig === "helmet" || it.cart) continue;
        const h = it.z + it.f.head[2] * it.k + 0.3, w = it.lane && it.walker;
        if (!w) { out.push({ x: it.x, y: it.y, r: 0.5, h }); continue; }
        // Cameras ask only between snaps, so cover where a walker is likely
        // to be before the next. A wall along the whole stretch would cost
        // low replay shots; walkers keep away from a low lens themselves.
        let a = it.gait.s, b = restOf(w).s;
        if (w.role === "coach") b = homeOf(w, [spot.ballX ?? CENTER_X, spot.los], spot.los);
        [a, b] = [Math.min(a, b), Math.max(a, b)];
        const pad = w.role === "coach" ? 3 : w.role === "camera" ? 0 : 2;
        a = Math.max(0, a - pad); b = Math.min(w.len, b + pad);
        const n = Math.min(8, Math.ceil((b - a) / 2));
        for (let i = 0; i <= n; i++) { const u = n ? a + ((b - a) * i) / n : a; out.push({ x: w.x + w.dx * u, y: w.y + w.dy * u, r: n ? 0.7 : 0.5, h }); }
      }
      return out;
    },
    update(t, camera) {
      const moved = t !== time.value;
      // With nothing told of the play, the sideline keeps its own time.
      if (!S.on && moved && began) S.clock += Math.min(0.1, Math.max(0, t - time.value)) || 0;
      began = true;
      time.value = t;
      const live = moved || watched, all = jumped;
      watched = jumped = false;
      if (live) {
        motion.step();
        if (S.on) drive();
        if (camera && !baking) for (const it of movers) if (roams(it, camera.position)) { roamed = true; break; }
      }
      if (!camera) { if (live) { animate(true); shade.draw(null); } return; }
      if (driven !== camera) { driven = camera; for (const [o, b] of passes) o.visible = b.faded > 0; }
      camera.updateMatrixWorld();
      select(camera, true);
      if (live) { animate(all); shadeDue = true; }
      layShade(camera);
      shade.mesh.visible = shade.tiles > 0;
    },
    chooser, items, shade, motion, carts,
    stats() {
      const lv = (list) => [0, 1, 2].map((l) => list.filter((i) => i.level === l).length);
      return {
        triangles: batches.reduce((s, b) => s + b.drawn, I.length / 3 + shade.tiles * 2),
        props: kitBatch.drawn, people: menBatch.drawn,
        draws: 1 + (shade.tiles ? 1 : 0) + batches.filter((b) => b.drawn > b.faded).length + batches.filter((b) => b.faded).length,
        propLevels: lv(kit), peopleLevels: lv(men),
        placed: { props: kit.length, people: men.filter((m) => m.fig !== "helmet").length },
        vertices: kitBatch.vertices + menBatch.vertices,
      };
    },
    dispose() {
      for (const o of group.children) { o.geometry.dispose(); o.material.dispose(); }
      for (const t of [propPal, menPal, rig, fades, runs]) t.tex.dispose();
      shade.dispose();
      group.removeFromParent();
    },
  });
}
