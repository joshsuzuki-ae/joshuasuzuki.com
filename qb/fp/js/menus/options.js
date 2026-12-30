// The settings screen.
import { h, button, setLabel, tabs, frame, scroller, over, svg, icon, key, chip } from "./kit.js";
import { settingGroups, settingValue, setSetting, restoreSetting, onSettingChange, onSettingsListed, fitValue, hasSetting } from "./settings.js";
import { cue, GFX_HINT, GFX_ABOUT } from "./bridge.js";
import { along, focusOn, focusables, touchSlide } from "./nav.js";

let lastGroup = null;

const gfx = (def) => def.id === "graphics.renderer";
// On an upright screen the view turns toward the reads on any pass play
// (openingYaw and uprightness in view.js); elsewhere only on RPOs and screens.
const upright = () => typeof innerWidth === "number" && innerHeight > 0 && innerWidth / innerHeight < 0.75;
const hintOf = (def, ctx) => {
  const hint = (typeof def.hint === "function" ? def.hint(ctx) : def.hint) || (gfx(def) ? GFX_HINT : "");
  if (def.id === "controls.touchStick" && /moving in the pocket|push lightly/i.test(hint)) return "A stick in the corner: a short drag steps, a longer drag scrambles.";
  return def.id === "controls.openingTurn" && /^On quick throws/.test(hint) && upright() ? "The view turns toward your reads at the snap." : hint;
};
const aboutOf = (def) => (typeof def.about === "string" && def.about) || (gfx(def) ? GFX_ABOUT : "");
const dimmed = (def, ctx) => !!def.dim && !!def.dim(ctx);
const val = (id, or) => (hasSetting(id) ? settingValue(id) : or);
const share = (def, v) => Math.max(0, Math.min(1, (v - def.min) / (def.max - def.min)));

// ------------------------------------------------------------ what is known about a setting

// The game's own settings bring no default; these are what a new player gets.
// Sound is left out: it is switched from the main menu too, and a link can start it off.
const OWN_DEFAULTS = { camera: "helmet", lines: "off", helmet: "on", quality: "auto" };
const isReset = (def) => def.type === "action" && (/(^|[.\-_])reset$/i.test(def.id) || /^reset\b/i.test(def.button || ""));
// The settings a reset action puts back: those sharing its prefix.
const resetScope = (def) => {
  const m = /^(.+[.\-_])reset$/i.exec(def.id);
  return m ? m[1] : null;
};
const covered = (def, items) => items.some((r) => r !== def && isReset(r) && resetScope(r) && def.id.startsWith(resetScope(r)));

// The value a setting starts with, or undefined where that isn't known for sure.
export function defaultOf(def, items = []) {
  if (!def || def.type === "action" || gfx(def) || def.id === "sound") return undefined;
  if (Object.hasOwn(OWN_DEFAULTS, def.id)) return fitValue(def, OWN_DEFAULTS[def.id]);
  if (def.get && !/^(controls|audio)\./.test(def.id) && !covered(def, items)) return undefined;
  return fitValue(def, def.default);
}
export function isChanged(def, items = [], v = settingValue(def.id)) {
  const d = defaultOf(def, items);
  return d !== undefined && v !== d;
}
export function resetTargets(def, items = []) {
  const scope = resetScope(def);
  return scope ? items.filter((d) => d !== def && d.type !== "action" && d.id.startsWith(scope)) : [];
}

export function valueWords(def, v) {
  if (def.type === "toggle") return v ? def.on || "On" : def.off || "Off";
  if (def.type === "choice") {
    const o = def.options.find((x) => x.value === v);
    return o ? o.label : "";
  }
  if (def.type === "range") {
    try {
      return String(def.format(v));
    } catch {
      return String(v);
    }
  }
  return "";
}

// Why a dimmed row has no effect now.
export function dimWhy(def, ctx = {}) {
  const own = typeof def.dimWhy === "function" ? def.dimWhy(ctx) : def.dimWhy;
  if (typeof own === "string" && own) return own;
  if (def.id.startsWith("audio.")) return "Sound is off. Turn it on to hear these. You can still adjust them.";
  if (def.id === "controls.moveRelative") return "Movement stick is off. Turn it on to use this.";
  return "Not in use with your other settings as they are.";
}

// Sub-headings inside a long group. Rows keep their order, so a heading
// gathers a run of neighbors.
const SECTIONS = {
  "controls.sensitivity": "Looking",
  "controls.invertY": "Looking",
  "controls.lobHold": "Throwing",
  "controls.clickAway": "Throwing",
  "controls.rightClickAway": "Throwing",
  "controls.dragStyle": "Looking and moving",
  "controls.touchStick": "Looking and moving",
  "controls.moveRelative": "Moving and turning",
  "controls.openingTurn": "Moving and turning",
  sound: "",
  "audio.master": "Mix",
};
const sectionOf = (def) => {
  if (typeof def.section === "string") return def.section;
  if (Object.hasOwn(SECTIONS, def.id)) return SECTIONS[def.id];
  if (def.id.startsWith("audio.") && def.type === "range") return "Mix";
  return null;
};
// [{ title, items }] in registry order, or null when headings wouldn't help.
export function sectionsOf(items) {
  if (items.length < 5) return null;
  const out = [];
  let known = 0;
  for (const def of items) {
    let title = isReset(def) ? "" : sectionOf(def);
    if (title) known++;
    else if (title === null) title = "More";
    const last = out[out.length - 1];
    // On touch the drag and stick rows lead into movement, so keep them together.
    if (last && (last.title === title || (last.title === "Looking and moving" && title === "Moving and turning"))) last.items.push(def);
    else out.push({ title, items: [def] });
  }
  const titled = out.filter((s) => s.title);
  if (known < 3 || !titled.length || new Set(titled.map((s) => s.title)).size < titled.length) return null;
  if (titled.length < 2 && titled[0].items.length === items.length) return null;
  return out;
}

// ------------------------------------------------------------ drawings

const W = 480;
const H = 270;
const n1 = (v) => Math.round(v * 10) / 10;
const pts = (list) => list.map((p) => `${n1(p[0])},${n1(p[1])}`).join(" ");
const P = (cls, d, more) => svg("path", { class: cls, d, ...more });
const C = (cls, cx, cy, r, more) => svg("circle", { class: cls, cx: n1(cx), cy: n1(cy), r: n1(r), ...more });
const R = (cls, x, y, w, hh, rx = 0, more) => svg("rect", { class: cls, x: n1(x), y: n1(y), width: n1(Math.max(0, w)), height: n1(Math.max(0, hh)), rx, ...more });
const G = (cls, ...kids) => svg("g", { class: cls }, kids);
const poly = (cls, list) => svg("polygon", { class: cls, points: pts(list) });
const line = (list) => "M" + list.map((p) => `${n1(p[0])} ${n1(p[1])}`).join("L");
const stage = (...kids) => svg("svg", { class: "st-svg", viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: "xMidYMid slice", "aria-hidden": "true" }, kids.flat(Infinity));
// Words pinned over a drawing, in the drawing's own measure.
const tag = (x, y, text, cls = "") => h("span", { class: `st-tag ${cls}`.trim(), text, vars: { "--x": `${n1((x / W) * 100)}%`, "--y": `${n1((y / H) * 100)}%` } });

function arrow(cls, x1, y1, x2, y2, head = 14) {
  const a = Math.atan2(y2 - y1, x2 - x1);
  const c = Math.cos(a);
  const s = Math.sin(a);
  const bx = x2 - c * head;
  const by = y2 - s * head;
  const k = head * 0.62;
  return G(`st-arrow ${cls}`, P("st-shaft", line([[x1, y1], [bx + c * 2, by + s * 2]])), poly("st-tip", [[x2, y2], [bx - s * k, by + c * k], [bx + s * k, by - c * k]]));
}

// A wedge from (x, y), `mid` degrees clockwise from straight up.
function wedge(cls, x, y, r, mid, half) {
  const at = (deg) => [x + Math.sin((deg * Math.PI) / 180) * r, y - Math.cos((deg * Math.PI) / 180) * r];
  const a = at(mid - half);
  const b = at(mid + half);
  return P(cls, `M${n1(x)} ${n1(y)}L${n1(a[0])} ${n1(a[1])}A${r} ${r} 0 ${half > 90 ? 1 : 0} 1 ${n1(b[0])} ${n1(b[1])}Z`);
}
const polar = (x, y, r, deg) => [x + Math.sin((deg * Math.PI) / 180) * r, y - Math.cos((deg * Math.PI) / 180) * r];

// The field from above.
function board(los = 170, gap = 44) {
  let d = "";
  for (let y = los % gap; y < H; y += gap) d += `M0 ${y}H${W}`;
  return G("st-board", R("st-turf", 0, 0, W, H), P("st-yard", d), P("st-los-soft", `M0 ${los}H${W}`));
}
const man = (x, y, cls = "st-man", r = 8) => C(cls, x, y, r);
const foe = (x, y, s = 6) => P("st-foe", `M${x - s} ${y - s}l${s * 2} ${s * 2}M${x + s} ${y - s}l${-s * 2} ${s * 2}`);

// The field through a lens: x across, z ahead, y up, in yards.
const lens = ({ horizon, eye, f, cx = W / 2 }) => (x, z, y = 0) => [cx + (f * x) / z, horizon + (f * (eye - y)) / z];
const EYES = { horizon: 96, eye: 3.2, f: 270, los: 10, near: 3.6 };
const FILM = { horizon: 62, eye: 13, f: 440, los: 36, near: 16 };

// One player standing at (x, y), `s` pixels tall, seen from behind.
function figure(x, y, s) {
  const u = s / 40;
  const q = (a, b) => `${n1(x + a * u)} ${n1(y + b * u)}`;
  const r = n1(4.8 * u);
  const head = `M${q(-4.8, -34.5)}a${r} ${r} 0 1 0 ${n1(9.6 * u)} 0a${r} ${r} 0 1 0 ${n1(-9.6 * u)} 0Z`;
  const body = `M${q(-3, -29.5)}L${q(3, -29.5)}Q${q(9.5, -29)} ${q(10, -24)}L${q(10.5, -15)}L${q(7.6, -14.5)}L${q(6.6, -21)}L${q(5.6, -14)}L${q(-5.6, -14)}L${q(-6.6, -21)}L${q(-7.6, -14.5)}L${q(-10.5, -15)}L${q(-10, -24)}Q${q(-9.5, -29)} ${q(-3, -29.5)}Z`;
  const legs = `M${q(-5.6, -14.5)}L${q(5.6, -14.5)}L${q(6.4, 0)}L${q(2.6, 0)}L${q(0, -9)}L${q(-2.6, 0)}L${q(-6.4, 0)}Z`;
  const shade = `M${q(-9, 0)}a${n1(9 * u)} ${n1(2.4 * u)} 0 1 0 ${n1(18 * u)} 0a${n1(9 * u)} ${n1(2.4 * u)} 0 1 0 ${n1(-18 * u)} 0Z`;
  return { head, body, legs, shade };
}

const OFFENSE = [[-2.8, -1], [-1.4, -1], [0, -1], [1.4, -1], [2.8, -1], [-13, -1], [-7, -2], [7.5, -2], [13, -1]];
const DEFENSE = [[-2.1, 1.2], [-0.7, 1.2], [0.7, 1.2], [2.1, 1.2], [-4.2, 5], [0, 5.5], [4.2, 5], [-13, 6], [13, 6], [-7, 5], [7.5, 5.5], [-6, 13], [6, 13]];

// The stadium as a camera sees it. `detail` 0..3 thins it out.
function scene(cam, { lines = false, ghost = false, mask = false, detail = 3, qb = false } = {}) {
  const at = lens(cam);
  const { horizon, los, near, f } = cam;
  const film = cam === FILM;
  const across = (z, x = film ? 26.6 : 60) => [at(-x, z), at(x, z)];
  const out = [R("st-sky", 0, 0, W, horizon + 2)];
  // Stands and lights.
  const top = horizon - (film ? 40 : 44);
  if (detail >= 2 && !film) {
    for (const x of [110, 370]) out.push(G("st-light", C("st-glow", x, top - 20, 30), C("st-glow", x, top - 20, 18), P("st-pole", `M${x} ${top - 14}V${top + 6}`), R("st-lamp", x - 17, top - 27, 34, 12, 2), P("st-lamp-grid", `M${x - 6} ${top - 27}v12M${x + 6} ${top - 27}v12M${x - 17} ${top - 21}h34`)));
  }
  out.push(P("st-stand", `M0 ${top + 8}Q${W / 2} ${top - 10} ${W} ${top + 8}V${horizon + 2}H0Z`));
  if (detail >= 1) out.push(P("st-stand-line", `M0 ${top + 20}Q${W / 2} ${top + 6} ${W} ${top + 20}`));
  if (detail >= 2) {
    const d = ["", ""];
    for (let i = 0; i < (detail >= 3 ? 130 : 50); i++) {
      const x = (i * 97.3) % W;
      const y = top + 9 + ((i * 31.7) % (horizon - top - 16));
      d[i % 3 ? 0 : 1] += `M${n1(x)} ${n1(y)}h0.1`;
    }
    out.push(P("st-crowd", d[0]), P("st-crowd st-crowd-2", d[1]));
  }
  out.push(R("st-wall", 0, horizon - 6, W, 8));
  out.push(R(film ? "st-apron" : "st-turf", 0, horizon, W, H - horizon));
  const far = film ? los + 70 : 70;
  if (film) out.push(poly("st-turf", [...across(near), ...across(far).reverse()]), poly("st-endzone", [...across(far - 10), ...across(far).reverse()]));
  // Mown stripes and yard lines.
  let stripes = "";
  let yards = "";
  for (let z = los - 10, i = 0; z < (film ? far - 9 : far); z += 5, i++) {
    if (z < near * 0.8) continue;
    if (detail >= 1 && i % 2) stripes += line([...across(z), ...across(z + 5).reverse()]) + "Z";
    if (detail >= 1 || i % 2 === 0) yards += line(across(z));
  }
  if (stripes) out.push(P("st-stripe", stripes));
  out.push(P("st-yard", yards));
  if (detail >= 3) {
    let hash = "";
    for (let z = Math.ceil(near); z < los + 25; z++) for (const x of [-3.1, 3.1]) hash += line([at(x - 0.35, z), at(x + 0.35, z)]);
    out.push(P("st-hash", hash));
  }
  if (film) out.push(P("st-side", line([at(-26.6, near), at(-26.6, far)]) + line([at(26.6, near), at(26.6, far)])));
  if (lines || ghost) {
    const band = (z, cls) => poly(cls, [...across(z), ...across(z + (film ? 1 : 0.45)).reverse()]);
    if (lines) out.push(band(los, "st-los"), band(los + 10, "st-gain"));
    else out.push(P("st-ghost", line(across(los)) + line(across(los + 10))));
  }
  const size = (z) => (f * (film ? 2.5 : 2)) / z;
  const crowd = (list, cls) => {
    const all = { head: "", body: "", legs: "", shade: "" };
    list
      .filter(([x], i) => detail >= 1 || Math.abs(x) < 5 || i % 2)
      .map(([x, dz]) => [x, los + dz])
      .sort((a, b) => b[1] - a[1])
      .forEach(([x, z]) => {
        const one = figure(...at(x, z), size(z));
        for (const k in all) all[k] += one[k];
      });
    return G(cls, detail >= 2 ? P("st-fig-shade", all.shade) : null, P("st-fig-legs", all.legs), P("st-fig-body", all.body), P("st-fig-head", all.head));
  };
  out.push(crowd(DEFENSE, "st-fig-them"), crowd(qb ? [...OFFENSE, [2.2, -5], [0, -5.5]] : [...OFFENSE, [3.6, -3]], "st-fig-us"));
  if (mask) {
    const rim = `M30 74Q40 22 ${W / 2} 20Q${W - 40} 22 ${W - 30} 74Q${W - 6} 150 ${W - 34} 240Q${W / 2} 290 34 240Q6 150 30 74Z`;
    const bars = `M10 214Q${W / 2} 250 ${W - 10} 214M${W / 2} 232V270M140 228L146 268M340 228L334 268`;
    out.push(P("st-bar", bars), P("st-bar-shine", bars, { transform: "translate(0 -2.5)" }), P("st-shell", `M-2 -2H${W + 2}V${H + 2}H-2Z${rim}`, { "fill-rule": "evenodd" }), P("st-rim", rim));
  }
  return out;
}

const eyesNow = (more = {}) => scene(EYES, { lines: val("lines", "off") === "on", mask: val("helmet", "on") === "on", ...more });

// A mouse seen from above, `lit` naming the pressed button.
function mouse(x, y, s = 1, lit = "") {
  const g = G("st-mouse",
    R("st-body", -30, -46, 60, 92, 30),
    lit === "left" ? P("st-lit", "M0 -46A30 30 0 0 0 -30 -16V-8H0Z") : null,
    lit === "right" ? P("st-lit", "M0 -46A30 30 0 0 1 30 -16V-8H0Z") : null,
    P("st-edge", "M-30 -8H30M0 -46V-8"),
    R("st-wheel", -4, -34, 8, 16, 4));
  g.setAttribute("transform", `translate(${x} ${y}) scale(${s})`);
  return g;
}
const finger = (x, y, r = 16) => G("st-finger", C("st-touch-ring", x, y, r * 1.7), C("st-touch", x, y, r));
const pointer = (x, y) => P("st-pointer", `M${x} ${y}v30l8 -7l6 13l6 -3l-6 -12h11z`);
const ball = (x, y, deg = 0, s = 1) => svg("g", { class: "st-ball", transform: `translate(${n1(x)} ${n1(y)}) rotate(${deg}) scale(${s})` }, svg("ellipse", { rx: 13, ry: 8 }), P("", "M-5 0H5M-2 -3V3M2 -3V3"));

// A slanted meter of `n` segments, `k` of them lit.
function meter(x, y, w, hh, n, k, cls = "st-fill") {
  const step = w / n;
  const seg = (i) => `M${n1(x + i * step + 4)} ${y}h${n1(step - 5)}l-5 ${hh}h${n1(-(step - 5))}Z`;
  let on = "";
  let off = "";
  for (let i = 0; i < n; i++) (i < k ? (on += seg(i)) : (off += seg(i)));
  return G("st-meter", off ? P("st-track", off) : null, on ? P(cls, on) : null);
}

// Every volume as a column, the one in hand lit.
function mixer(items, focus, muted) {
  const cols = items.filter((d) => d.type === "range" && d.id.startsWith("audio.")).slice(0, 7);
  if (!cols.length) return null;
  const span = 400 / cols.length;
  const out = [];
  const tags = [];
  cols.forEach((d, i) => {
    const x = 40 + span * (i + 0.5);
    const k = Math.round(share(d, settingValue(d.id)) * 10);
    const hot = !focus || d.id === focus;
    let on = "";
    let off = "";
    const bw = Math.min(44, span - 18);
    for (let j = 0; j < 10; j++) {
      const seg = `M${n1(x - bw / 2)} ${196 - j * 15}h${n1(bw)}v10h${n1(-bw)}Z`;
      if (j < k) on += seg;
      else off += seg;
    }
    out.push(G(hot ? "st-col st-col-hot" : "st-col", off ? P("st-track", off) : null, on ? P(muted ? "st-fill-off" : hot ? "st-fill" : "st-fill-dim", on) : null));
    tags.push(tag(x, 230, d.label, hot ? "st-tag-hot" : ""), tag(x, 40, valueWords(d, settingValue(d.id)), hot ? "st-tag-big st-tag-hot" : "st-tag-big"));
  });
  return { art: stage(out), tags };
}

const glyph = (name, x, y, s, cls = "st-glyph") => {
  const g = icon(name, cls);
  for (const [k, v] of Object.entries({ x: x - s / 2, y: y - s / 2, width: s, height: s })) g.setAttribute(k, v);
  return g;
};

const HOLD = { quick: 200, standard: 260, relaxed: 360 };
const DETAIL = { low: 1, medium: 2, high: 3 };

// What each known setting looks like and what its value does.
// Each returns { art, tags, say, more } or null to fall back.
const KNOWN = {
  camera: {
    values: ["helmet", "sky"],
    bind: "cam",
    says: { helmet: "You see each snap through the quarterback's eyes.", sky: "You see the whole formation from high behind the offense." },
    tiles: { helmet: "Through his eyes", sky: "From above" },
    thumbs: (v) => stage(v === "sky" ? scene(FILM, { lines: true, qb: true, detail: 2 }) : scene(EYES, { mask: true, detail: 2 })),
    draw: (v) => ({ art: stage(v === "sky" ? scene(FILM, { lines: true, qb: true }) : eyesNow()) }),
  },
  lines: {
    values: ["off", "on"],
    bind: "lines",
    says: { off: "The helmet view stays clear. Film cam still shows both lines by default.", on: "Both lines are drawn in the helmet view and in film cam." },
    draw: (v) => ({
      art: stage(eyesNow({ lines: v === "on", ghost: v !== "on", mask: false })),
      more: h("div", { class: "st-keys" }, h("span", {}, h("i", { class: "st-sw-los" }), "Line of scrimmage"), h("span", {}, h("i", { class: "st-sw-gain" }), "First down")),
    }),
  },
  helmet: {
    values: ["on", "off"],
    says: { on: "The helmet shell and facemask frame the edge of your view.", off: "Nothing frames the view. The whole field is clear to the edges." },
    draw: (v) => ({ art: stage(eyesNow({ mask: v === "on" })), note: val("camera", "helmet") === "sky" ? "This shows in the helmet view. Each snap now starts in film cam." : "" }),
  },
  "camera-shake": {
    values: ["full", "reduced", "off"],
    says: {
      full: "You feel your steps, and a jolt when you're hit.",
      reduced: "The same motion at a little under half strength.",
      off: "Turns this motion off.",
    },
    draw: (v) => {
      const k = { full: 1, reduced: 0.45 }[v] || 0;
      // Steps that build, then one knock that settles.
      const wave = (a) => line(Array.from({ length: 121 }, (_, i) => {
        const u = i / 120;
        const steps = Math.sin(u * Math.PI * 9) * (0.35 + 0.45 * Math.min(1, u / 0.6));
        const hit = u > 0.68 ? Math.sin((u - 0.68) * 34) * Math.exp(-(u - 0.68) * 11) * 1.1 : 0;
        return [70 + u * 340, 208 - a * 26 * (u > 0.68 ? hit + steps * 0.3 : steps)];
      }));
      const tilt = svg("g", { transform: `translate(240 135) rotate(${n1(-4 * k)}) scale(${1 + 0.14 * k}) translate(-240 ${n1(-135 + 6 * k)})` }, scene(EYES, { lines: val("lines", "off") === "on", detail: 2 }));
      return {
        art: stage(tilt, R("st-plate", 50, 172, 380, 72, 10), k < 1 ? P("st-ghost", wave(1)) : null, P("st-hot", wave(k || 0.12))),
        note: val("camera", "helmet") === "sky" ? "This moves the helmet view. Each snap now starts in film cam." : "",
      };
    },
  },
  "head-turn": {
    values: ["full", "reduced", "off"],
    says: {
      full: "You turn away from the defense to sell the fake, then come round.",
      reduced: "A smaller, gentler turn through the fake.",
      off: "Your eyes stay downfield through the fake.",
    },
    draw: (v) => {
      const a = { full: 150, reduced: 75 }[v] || 0, x = 240, y = 160, r = 50;
      const arc = (deg) => { const p = polar(x, y, r, deg); return `M${x} ${y - r}A${r} ${r} 0 0 1 ${n1(p[0])} ${n1(p[1])}`; };
      const from = polar(x, y, r, a - 16), to = polar(x, y, r, a + 6);
      return {
        art: stage(board(76), [196, 218, 240, 262, 284].map((m) => man(m, 92, "st-man", 7)), [207, 273].map((m) => foe(m, 60)), [110, 370].map((m) => foe(m, 44)),
          a ? wedge("st-cone", x, y, 92, 0, 26) : null, wedge("st-cone-hot", x, y, 92, a, 26),
          a < 150 ? P("st-ghost", arc(150)) : null,
          a ? [P("st-hot", arc(a - 10)), arrow("st-gold", from[0], from[1], to[0], to[1], 15)] : null,
          man(x - 44, 222, "st-man", 9), man(x, y, "st-me", 13)),
        note: val("camera", "helmet") === "sky" ? "This turns the helmet view. Each snap now starts in film cam." : "",
      };
    },
  },
  quality: {
    values: ["auto", "high", "medium", "low"],
    says: { auto: "Lighter on your device. Detail moves up and down to keep play smooth.", high: "Holds the most detail and the fullest motion. Asks more of your device.", medium: "Holds a balance of detail and speed, with calmer motion between plays.", low: "Holds the lightest detail for the fastest frames." },
    tiles: { auto: "Adapts live", high: "Most detail", medium: "Balanced", low: "Fastest" },
    draw: (v) => {
      const k = DETAIL[v] || 3;
      const bars = [1, 2, 3].map((i) => R(v === "auto" ? "st-fill-soft" : i <= k ? "st-fill" : "st-track", 372 + i * 22, 246 - i * 16, 16, i * 16, 2));
      return { art: stage(scene(EYES, { detail: k, lines: true }), R("st-plate", 380, 186, 86, 72, 8), bars) };
    },
  },
  "graphics.renderer": {
    values: ["enhanced", "standard"],
    says: { enhanced: "A more detailed stadium and players.", standard: "A lighter picture that asks less of your device." },
    tiles: { enhanced: "More detail", standard: "Lighter on your device" },
    thumbs: (v) => stage(scene(EYES, { detail: v === "enhanced" ? 3 : 0, lines: true })),
    draw: (v) => ({ art: stage(scene(EYES, { detail: v === "enhanced" ? 3 : 0, lines: true })) }),
  },
  sound: {
    type: "toggle",
    draw: (v, def, o) => {
      const m = mixer(o.items, null, !v);
      if (m) return { ...m, say: v ? "Every channel plays at the level set in the mix." : "The whole game is silent. Your mix is kept for when sound comes back." };
      return { art: stage(C("st-halo", 240, 135, 78), glyph(v ? "sound" : "mute", 240, 135, 84, v ? "st-glyph st-glyph-hot" : "st-glyph")) };
    },
  },
  "controls.sensitivity": {
    type: "range",
    bind: "look",
    draw: (v, def, o) => {
      const x = 240;
      const y = 236;
      const turn = (k) => Math.min(80, 34 * k);
      const d = defaultOf(def, o.items) ?? 1;
      const a = turn(v);
      const tip = polar(x, y, 170, a);
      const arc = (deg, r) => {
        const p = polar(x, y, r, deg);
        return `M${x} ${y - r}A${r} ${r} 0 0 1 ${n1(p[0])} ${n1(p[1])}`;
      };
      return {
        art: stage(board(120), wedge("st-cone", x, y, 190, a, 26), P("st-ghost", line([[x, y], polar(x, y, 190, 0)])),
          v !== d ? P("st-ref", line([[x, y], polar(x, y, 190, turn(d))])) : null,
          P("st-hot", arc(a, 120)), P("st-hot", line([[x, y], tip])), man(x, y, "st-me", 13)),
        tags: [tag(92, 60, o.ctx.touch ? "Same drag" : "Same movement"), tag(92, 84, "turns this far", "st-tag-hot")],
        say: v === d ? "The view turns at the standard speed." : `The view turns ${v > d ? "further" : "less"} than at the default, for the same movement.`,
      };
    },
  },
  "controls.invertY": {
    type: "toggle",
    draw: (v, def, o) => {
      // With the field following the finger, an upward drag already looks down.
      const grab = o.ctx.touch && val("controls.dragStyle", "steer") === "grab";
      const down = !!v !== grab;
      return {
        art: stage(P("st-split", "M240 40V230"),
          o.ctx.touch ? finger(120, 170) : mouse(120, 168, 0.8),
          arrow("st-plain", 120, 122, 120, 62),
          C("st-halo", 360, 140, 62),
          down ? arrow("st-gold", 360, 100, 360, 182, 20) : arrow("st-gold", 360, 182, 360, 100, 20)),
        tags: [tag(120, 240, o.ctx.touch ? "Drag up" : "Move up"), tag(360, 240, down ? "Look down" : "Look up", "st-tag-hot")],
        say: `${o.ctx.touch ? "Dragging" : "Moving"} up looks ${down ? "down" : "up"}${grab ? ", with the field following your finger" : ""}.`,
      };
    },
  },
  "controls.lobHold": {
    values: Object.keys(HOLD),
    bind: "lob",
    draw: (v, def, o) => {
      const x0 = 50;
      const span = 380;
      const at = (ms) => x0 + (ms / 500) * span;
      const cut = at(HOLD[v]);
      return {
        art: stage(P("st-ghost", "M60 150Q240 128 420 150"), P("st-hot st-dash", "M60 150Q240 -20 420 150"), ball(240, 65), man(60, 150, "st-me", 9), man(420, 150, "st-man", 9),
          R("st-track", x0, 196, span, 16, 3), R("st-fill-dim", x0, 196, cut - x0, 16, 3), R("st-fill", cut, 196, x0 + span - cut, 16, 3),
          Object.values(HOLD).map((ms) => P("st-tick", `M${n1(at(ms))} 218v8`)), R("st-thumb", cut - 3, 188, 6, 32, 3)),
        tags: [tag((x0 + cut) / 2, 246, "Bullet"), tag((cut + x0 + span) / 2, 246, "Lob", "st-tag-hot"), tag(240, 118, "Lob", "st-tag-hot")],
        say: `Hold ${o.ctx.touch ? "a receiver's tag" : "the click"} for ${HOLD[v] / 1000} seconds and the throw becomes a lob.`,
      };
    },
  },
  "controls.clickAway": {
    values: ["anywhere", "near"],
    bind: "throwLit",
    says: { anywhere: "A click on open grass throws to the highlighted receiver.", near: "A click on open grass does nothing. Click the receiver himself." },
    draw: (v) => {
      const go = v === "anywhere";
      return {
        art: stage(board(200), man(110, 120), man(370, 130), foe(120, 92), foe(362, 104), foe(336, 84),
          go ? P("st-hot st-dash", "M240 240Q300 150 300 104") : null,
          C("st-ring", 300, 104, 17), man(300, 104, "st-me", 9), man(240, 240, "st-man", 10),
          go ? C("st-ring st-ring-soft", 150, 176, 14) : P("st-no", "M138 164l24 24M162 164l-24 24"),
          pointer(154, 180)),
        tags: [tag(290, 66, "Lit receiver", "st-tag-hot"), tag(150, 146, go ? "Click here" : "No throw")],
      };
    },
  },
  "controls.rightClickAway": {
    type: "toggle",
    bind: "away",
    says: { true: "Right-clicking during a play throws the ball away.", false: "Right-clicking during a play won't throw the ball away. T always does." },
    draw: (v) => ({
      art: stage(board(190), R("st-out", 380, 0, 100, H), P("st-side", `M380 0V${H}`), mouse(120, 140, 1.15, v ? "right" : ""),
        P(v ? "st-hot st-dash" : "st-ghost", "M200 210Q300 30 430 110"), ball(430, 110, 30), man(200, 214, "st-me", 10)),
      tags: [tag(430, 250, "Sideline"), tag(120, 232, v ? "Right-click" : "Right-click off", v ? "st-tag-hot" : "")],
    }),
  },
  "controls.dragStyle": {
    values: ["steer", "grab"],
    bind: "look",
    says: { steer: "Drag right and your head turns right.", grab: "Drag right and the field slides right with your finger, so you look left." },
    draw: (v) => {
      const steer = v === "steer";
      return {
        art: stage(scene(EYES, { detail: 2 }), R("st-veil", 0, 0, W, H),
          finger(200, 196), arrow("st-plain", 236, 196, 330, 196, 18),
          steer ? arrow("st-gold", 170, 96, 310, 96, 22) : arrow("st-gold", 310, 96, 170, 96, 22)),
        tags: [tag(240, 60, steer ? "Look right" : "Look left", "st-tag-hot"), tag(240, 246, "Drag right")],
      };
    },
  },
  "controls.touchStick": {
    type: "toggle",
    bind: "move",
    says: { true: "A short drag takes a small step. A longer drag scrambles, and you can throw on the run.", false: "The stick is hidden. Tap Scramble for an assisted scramble out of the pocket." },
    draw: (v) => ({
      art: stage(R("st-body", 110, 50, 260, 170, 18), P("st-yard", "M112 120H368M112 150H368M112 185H368"),
        v ? G("", C("st-ring", 160, 172, 30), C("st-me", 170, 162, 13), arrow("st-gold", 190, 142, 226, 106, 12)) : C("st-ghost", 160, 172, 30)),
      tags: [tag(240, 246, v ? "Stick shown" : "Stick hidden", v ? "st-tag-hot" : "")],
    }),
  },
  "controls.moveRelative": {
    values: ["field", "view"],
    bind: "move",
    says: { field: "Forward always takes you straight downfield.", view: "Forward takes you the way you are looking. Film cam keeps forward downfield." },
    draw: (v) => {
      const x = 200;
      const y = 220;
      const look = 42;
      const to = polar(x, y, 130, v === "view" ? look : 0);
      return {
        art: stage(board(130), wedge("st-cone", x, y, 200, look, 22), P("st-ref", line([[x, y], polar(x, y, 190, look)])), arrow("st-gold", x, y, to[0], to[1], 20), man(x, y, "st-me", 13)),
        tags: [tag(392, 70, "Looking"), v === "view" ? tag(to[0] + 64, to[1] + 34, "Forward", "st-tag-hot") : tag(x - 52, to[1] + 8, "Forward", "st-tag-hot")],
      };
    },
  },
  "controls.openingTurn": {
    type: "toggle",
    says: { false: "At the snap the view stays where you left it." },
    draw: (v) => {
      const x = 180;
      const y = 230;
      return {
        art: stage(board(180), P("st-route", "M290 196V120L350 90M330 196V140L410 130"), man(290, 196), man(330, 196), man(120, 196),
          wedge(v ? "st-cone-hot" : "st-cone", x, y, 210, v ? 44 : 0, 24),
          v ? [P("st-ref", line([[x, y], [x, y - 170]])), P("st-hot", `M${x} ${y - 120}A120 120 0 0 1 ${polar(x, y, 120, 30).map(n1).join(" ")}`), arrow("st-gold", ...polar(x, y, 120, 28), ...polar(x, y, 120, 38), 14)] : null,
          man(x, y, "st-me", 13)),
        tags: [tag(380, 64, "The play", v ? "st-tag-hot" : "")],
        say: !v ? "" : upright() ? "In helmet view, your head turns toward your reads at the snap." : "In the helmet view, your head turns toward the play at the snap on RPOs and screens run to one side.",
      };
    },
  },
  guide: {
    type: "action",
    draw: (v, def, o) => {
      const steps = ["Look", "Throw", "Lob", "Move"];
      return {
        art: stage(P("st-route", "M84 135H396"), steps.map((s, i) => G("", C(i === 0 ? "st-me" : "st-step", 84 + i * 104, 135, 24), glyph(i === 0 ? "play" : ["", "arrowRight", "up", "arrows"][i], 84 + i * 104, 135, 24, i === 0 ? "st-glyph st-glyph-ink" : "st-glyph")))),
        tags: steps.map((s, i) => tag(84 + i * 104, 186, s, i === 0 ? "st-tag-hot" : "")),
      };
    },
  },
  credits: { type: "action", draw: () => ({ art: stage(C("st-halo", 240, 135, 70), glyph("book", 240, 135, 72)) }) },
  "graphics.reload": { type: "action", draw: () => ({ art: stage(C("st-halo", 240, 135, 70), glyph("restart", 240, 135, 72, "st-glyph st-glyph-hot")) }) },
};

// The known treatment for a setting, only while its shape still matches.
export function knownFor(def) {
  const k = Object.hasOwn(KNOWN, def.id) ? KNOWN[def.id] : null;
  if (!k) return null;
  if (k.values) return def.type === "choice" && def.options.every((o) => k.values.includes(o.value)) ? k : null;
  return k.type === def.type ? k : null;
}

const AUDIO_SAYS = {
  "audio.master": "Scales every other channel together.",
  "audio.voice": "Sets how loud the coach on the radio and the quarterback are.",
  "audio.crowd": "Sets how loud the stadium and its reactions are.",
  "audio.effects": "Sets how loud the ball, hits, footsteps, whistles and weather are.",
  "audio.ui": "Sets how loud menus and buttons sound.",
};

function resetArt(def, o) {
  const all = resetTargets(def, o.items);
  const moved = all.filter((d) => isChanged(d, o.items));
  if (!all.length) return { art: stage(C("st-halo", 240, 135, 70), glyph("restart", 240, 135, 72)) };
  const shown = moved.slice(0, 4);
  return {
    art: stage(C("st-halo", 240, 120, 62), glyph(moved.length ? "restart" : "check", 240, 120, 64, moved.length ? "st-glyph st-glyph-hot" : "st-glyph st-glyph-good")),
    tags: [tag(240, 222, moved.length ? `${moved.length} to restore` : "All at default", "st-tag-big")],
    say: moved.length ? `One press puts ${moved.length === 1 ? "this setting" : `these ${moved.length} settings`} back to default.` : "Everything here is already at its default.",
    more: moved.length
      ? h("ul", { class: "st-list" }, shown.map((d) => h("li", {}, h("span", { text: d.label }), h("span", { class: "st-swap" }, h("s", { text: valueWords(d, settingValue(d.id)) }), icon("arrowRight"), h("b", { text: valueWords(d, defaultOf(d, o.items)) })))), moved.length > shown.length ? h("li", {}, h("span", { text: `and ${moved.length - shown.length} more` })) : null)
      : null,
  };
}

function genericArt(def, v) {
  if (def.type === "toggle") {
    return { art: stage(R(v ? "st-fill" : "st-track", 160, 95, 160, 80, 40), C(v ? "st-knob-on" : "st-thumb", v ? 280 : 200, 135, 31)) };
  }
  if (def.type === "range") {
    const k = share(def, v);
    return { art: stage(meter(60, 160, 364, 34, 20, Math.round(k * 20))), tags: [tag(240, 104, valueWords(def, v), "st-tag-huge"), tag(84, 224, valueWords(def, def.min)), tag(396, 224, valueWords(def, def.max))] };
  }
  if (def.type === "choice") {
    const n = def.options.length;
    const i = def.options.findIndex((o) => o.value === v);
    const cells = Math.min(n, 8);
    const w = 360 / cells;
    return {
      art: stage(Array.from({ length: cells }, (_, j) => R(j === Math.min(i, cells - 1) ? "st-fill" : "st-track", 60 + j * w + 3, 170, w - 6, 14, 3))),
      tags: [tag(240, 116, valueWords(def, v), "st-tag-huge st-tag-wide"), tag(240, 220, `${i + 1} of ${n}`)],
    };
  }
  return { art: stage(C("st-halo", 240, 135, 70), glyph("next", 240, 135, 72)) };
}

function illustrate(def, v, o) {
  if (isReset(def)) return resetArt(def, o);
  const k = knownFor(def);
  if (k) {
    const out = k.draw(v, def, o);
    if (out) {
      out.say ||= (k.says && k.says[String(v)]) || "";
      out.known = k;
      return out;
    }
  }
  if (def.type === "range" && def.id.startsWith("audio.")) {
    const m = mixer(o.items, def.id, dimmed(def, o.ctx));
    if (m) return { ...m, say: AUDIO_SAYS[def.id] || "" };
  }
  return { ...genericArt(def, v), generic: true };
}

// The binding in play that goes with a setting, from the controls sheet.
function bindingFor(id, touch) {
  if (!id) return null;
  try {
    const c = globalThis.fpControls;
    if (c && typeof c.bindings === "function") {
      for (const g of c.bindings({ device: touch ? "touch" : "desktop" }) || []) for (const r of g.rows || []) if (r && r.id === id) return r;
      return null;
    }
  } catch {
    return null;
  }
  return null;
}

// ------------------------------------------------------------ rows

const still = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
function play(el, frames, ms = 220) {
  if (el && el.animate && !still()) el.animate(frames, { duration: ms, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)" });
}
const POP = [{ transform: "scale(0.92)" }, { transform: "scale(1.06)", offset: 0.55 }, { transform: "scale(1)" }];

// One setting as one stop for the arrow keys: left and right change it.
function settingRow(def, ctx, told, o) {
  const id = `qm-set-${def.id.replace(/[^\w-]/g, "-")}`;
  const hint = hintOf(def, ctx);
  const note = hint || typeof def.hint === "function" ? h("span", { class: "qm-set-hint", id: `${id}-h`, text: hint }) : null;
  const extra = (def.dim && !o.shared) || isReset(def) ? h("span", { class: "st-extra", id: `${id}-x`, hidden: true }) : null;
  const words = h("div", { class: "qm-set-words" }, h("span", { class: "qm-set-label", id, text: def.label }), note, extra);
  const row = h("div", { class: "qm-set", dataset: { type: def.type, setting: def.id } }, words);
  const describe = [note && `${id}-h`, extra && `${id}-x`, def.dim && o.shared && "st-banner"].filter(Boolean).join(" ");
  const aria = { "aria-labelledby": id, "aria-describedby": describe || null };
  const base = defaultOf(def, o.items);
  const put = (v, sound, d = 0, set = setSetting) => {
    const was = settingValue(def.id);
    told(def);
    const now = set(def.id, v);
    if (now !== was) cue(sound || "adjust");
    else {
      cue("error");
      if (d) play(api.stop, [{ transform: "translateX(0)" }, { transform: `translateX(${d * 4}px)` }, { transform: "translateX(0)" }], 180);
    }
    api.sync();
    return now;
  };
  const api = { row, def, stop: null, sync() {}, turn: () => false, press: () => false, pop: () => api.stop, base };
  api.restore = () => (base !== undefined && settingValue(def.id) !== base ? (put(base, "select", 0, restoreSetting), true) : false);

  if (def.type === "toggle") {
    const state = h("span", { class: "qm-switch-state" });
    const stop = button({ cls: "qm-switch", role: "switch", ...aria, sound: null, go: () => api.press() }, state, h("span", { class: "qm-switch-track", "aria-hidden": "true" }, h("i")));
    api.stop = stop;
    api.pop = () => state;
    api.sync = () => {
      const on = !!settingValue(def.id);
      stop.setAttribute("aria-checked", String(on));
      state.textContent = on ? def.on || "On" : def.off || "Off";
    };
    api.press = () => (put(!settingValue(def.id), settingValue(def.id) ? "toggleOff" : "toggleOn"), true);
    api.turn = (d) => (put(d > 0, d > 0 ? "toggleOn" : "toggleOff", d), true);
    row.append(stop);
  } else if (def.type === "choice") {
    const opts = def.options;
    const group = h("div", { class: "qm-seg", role: "radiogroup", tabindex: "0", ...aria });
    const k = knownFor(def);
    const tiles = o.roomy && k && k.tiles;
    if (tiles) row.dataset.tiles = k.thumbs ? "art" : "";
    const width = opts.reduce((n, x) => n + x.label.length + 3, 0);
    if (width > 38 || opts.length > 5) row.dataset.wide = "";
    const btns = opts.map((x) => {
      const b = h("button", { type: "button", class: "qm-seg-opt", role: "radio", tabindex: "-1", "data-skip": "", "data-value": String(x.value), text: x.label });
      if (tiles) b.dataset.say = tiles[x.value];
      if (tiles && def.id === "quality") b.dataset.bars = String(DETAIL[x.value] || 0);
      if (tiles && k.thumbs) b.append(h("span", { class: "st-thumb-art", "aria-hidden": "true" }, k.thumbs(x.value)));
      b.addEventListener("click", () => {
        group.focus({ preventScroll: true });
        if (settingValue(def.id) !== x.value) put(x.value, "select");
      });
      return b;
    });
    group.append(...btns);
    const at = () => opts.findIndex((x) => x.value === settingValue(def.id));
    api.stop = group;
    api.pop = () => btns[at()];
    api.sync = () => {
      const v = settingValue(def.id);
      btns.forEach((b, i) => b.setAttribute("aria-checked", String(opts[i].value === v)));
    };
    api.turn = (d) => (put(opts[along(at(), d, opts.length)].value, "adjust", d), true);
    api.press = () => (put(opts[along(at(), 1, opts.length, true)].value, "adjust"), true);
    row.append(group);
  } else if (def.type === "range") {
    const out = h("output", { class: "qm-range-out", "aria-hidden": "true" });
    const input = h("input", { class: "qm-range", type: "range", min: def.min, max: def.max, step: def.step, ...aria });
    const slide = (v) => {
      const was = settingValue(def.id);
      told(def);
      if (setSetting(def.id, v) !== was) cue("adjust");
      api.sync();
    };
    const native = touchSlide(input, def, slide, 18, () => api.sync());
    input.addEventListener("input", () => (native() ? slide(Number(input.value)) : api.sync()));
    api.stop = input;
    api.pop = () => out;
    api.sync = () => {
      const v = settingValue(def.id);
      const text = valueWords(def, v);
      input.value = String(v);
      input.setAttribute("aria-valuetext", text);
      input.style.setProperty("--fill", `${(share(def, v) * 100).toFixed(1)}%`);
      out.textContent = text;
    };
    api.turn = (d) => (put(settingValue(def.id) + d * def.step, "adjust", d), true);
    const mark = base !== undefined && base > def.min && base < def.max ? h("i", { class: "st-notch", "aria-hidden": "true", vars: { "--at": share(def, base).toFixed(4) } }) : null;
    row.append(h("div", { class: "qm-range-box" }, h("span", { class: "st-slide" }, mark, input), out));
  } else {
    const label = def.button || "Open";
    const reset = isReset(def);
    const done = reset && def.done === label ? "Restored" : def.done;
    let timer = 0;
    const glyphName = reset || def.id === "graphics.reload" ? "restart" : def.id === "guide" ? "play" : def.id === "credits" ? "book" : null;
    const stop = button({ label, kind: "quiet", glyph: glyphName, "aria-label": `${label}: ${def.label}`, "aria-describedby": describe || null, sound: "select", go: () => {
      told(def);
      def.run(ctx);
      if (!done) return;
      setLabel(stop, done);
      stop.dataset.done = "";
      clearTimeout(timer);
      timer = setTimeout(() => (setLabel(stop, label), delete stop.dataset.done), 1600);
    } });
    api.stop = stop;
    api.drop = () => clearTimeout(timer);
    if (reset) {
      row.dataset.reset = "";
      const all = resetTargets(def, o.items);
      if (all.length) {
        api.sync = () => {
          const n = all.filter((d) => isChanged(d, o.items)).length;
          row.toggleAttribute("data-idle", !n);
          extra.hidden = false;
          extra.textContent = n ? `${n} changed ${n === 1 ? "setting goes" : "settings go"} back to default` : "All at default";
        };
      }
    }
    row.append(stop);
  }
  row.addEventListener("focusin", () => told(def));
  row.addEventListener("pointerenter", (ev) => ev.pointerType === "mouse" && told(def));
  row.addEventListener("click", (ev) => {
    if (ev.target.closest("button, input, .qm-seg")) return;
    focusOn(api.stop);
    told(def);
    if (def.type === "toggle") api.press();
  });
  const show = api.sync;
  let seen = settingValue(def.id);
  api.sync = () => {
    show();
    const v = settingValue(def.id);
    if (base !== undefined) row.toggleAttribute("data-changed", v !== base);
    if (def.dim) {
      const off = dimmed(def, ctx);
      row.toggleAttribute("data-dim", off);
      if (!o.shared) {
        extra.hidden = !off;
        extra.textContent = off ? dimWhy(def, ctx) : "";
      }
    }
    if (note && typeof def.hint === "function") note.textContent = hintOf(def, ctx);
    if (v !== seen) {
      seen = v;
      if (!gfx(def)) play(api.pop(), POP);
    }
  };
  api.sync();
  return api;
}

// ------------------------------------------------------------ the screen

const GROUP_ICONS = { Game: "flag", Controls: "pad", Audio: "sound", Graphics: "screen" };

// `ctx`: { inGame, touch, close() }.
export function settingsScreen({ ctx, back, kicker, group = null }) {
  let rows = [];
  let groups = settingGroups(ctx);
  let at = [group, lastGroup].find((g) => groups.some((x) => x.name === g)) || (groups[0] && groups[0].name);
  let bar = null;
  let shape = "";
  let items = [];
  let banner = null;
  let tally = null;
  const list = h("div", { class: "qm-set-list", "data-nav-list": "y", "data-nav-stop": "" });
  const box = scroller("qm-set-scroll", list);
  // Back on the first row, the headings above it come into view too.
  list.addEventListener("focusin", (ev) => {
    if (rows[0] && rows[0].row.contains(ev.target) && el.closest(".qm")?.dataset.input === "keys") requestAnimationFrame(() => (box.scrollTop = 0));
  });
  const side = h("aside", { class: "qm-set-about", "aria-hidden": "true" });
  const nav = h("div", { class: "qm-set-nav" });
  const shapeOf = (gs) => gs.map((g) => `${g.name}:${g.items.map((d) => (d.follows ? `${d.id}=${d.default}` : d.id)).join()}`).join("|");
  const counts = new Map();
  let restoreKey = null;

  let telling = null;
  let drawn = "";
  const told = (def) => {
    const moved = !telling || telling.id !== def.id;
    telling = def;
    for (const r of rows) r.row.toggleAttribute("data-told", r.def.id === def.id);
    const v = settingValue(def.id);
    const hint = hintOf(def, ctx);
    const about = aboutOf(def);
    const news = about && typeof def.hint === "function" ? def.hint(ctx) : "";
    const fresh = news && news !== about && news !== GFX_HINT && news !== def.calm ? news : "";
    const off = dimmed(def, ctx);
    const changed = isChanged(def, items, v);
    if (restoreKey) restoreKey.hidden = !changed;
    // Drawings read their neighbors too, so any value in view counts.
    const sig = [def.id, v, hint, fresh, off, ...items.map((d) => settingValue(d.id)), val("camera"), val("lines"), val("helmet")].join("|");
    if (sig === drawn) return;
    drawn = sig;

    let pic;
    try {
      pic = illustrate(def, v, { ctx, items });
    } catch {
      pic = { ...genericArt(def, v), generic: true };
    }
    const now = valueWords(def, v);
    const art = h("div", { class: "st-art", "data-art": pic.generic ? "plain" : def.id, "data-off": off ? "" : null }, pic.art, h("div", { class: "st-tags" }, pic.tags || []));
    const base = defaultOf(def, items);
    const k = pic.known;
    const why = off ? dimWhy(def, ctx) : "";
    // On a narrow screen one line has to do: the most pressing first.
    const brief = why || fresh || pic.note || pic.say || about || hint;

    let more = pic.more || null;
    if (!more && k && k.says && def.type === "choice") {
      more = h("ul", { class: "st-list st-opts" }, def.options.map((x) => h("li", { "data-on": x.value === v ? "" : null }, h("b", { text: x.label }), h("span", { text: k.says[x.value] }))));
    } else if (!more && pic.generic && def.type === "choice" && def.options.length <= 6) {
      more = h("ul", { class: "st-list st-opts st-opts-plain" }, def.options.map((x) => h("li", { "data-on": x.value === v ? "" : null }, h("b", { text: x.label }))));
    }
    const listed = !!(more && more.classList.contains("st-opts") && k);
    // Where the list of options already says it all, the summary is left out.
    const full = listed && (gfx(def) || ["camera", "camera-shake", "head-turn", "helmet", "quality", "lines"].includes(def.id)) ? "" : about || (pic.say ? "" : hint);
    const bind = k && bindingFor(k.bind, ctx.touch);
    const keys = bind ? [].concat(bind.keys || []).slice(0, 4) : [];
    const or = keys.length && bind.gesture ? h("span", { class: "st-or", text: "or" }) : null;
    const facts = [];
    if (base !== undefined) facts.push(h("div", {}, h("dt", { text: "Default" }), h("dd", { text: valueWords(def, base) })));
    if (bind && (keys.length || bind.gesture)) facts.push(h("div", {}, h("dt", { text: bind.action || "In play" }), h("dd", { class: "st-bind" }, keys.map((x) => key(String(x), true)), or, bind.gesture ? h("span", { text: bind.gesture }) : null)));

    side.replaceChildren(
      art,
      h("div", { class: "st-copy" },
        h("div", { class: "st-top" }, over(def.group), changed ? chip("Changed", "hot") : null),
        h("div", { class: "st-title" }, h("h2", { text: def.label }), now ? h("b", { class: "st-now", "data-long": now.length > 14 ? "" : null, text: now }) : null),
        h("p", { class: `st-brief${why || fresh ? " st-brief-warn" : ""}`, text: brief }),
        why ? h("p", { class: "st-why", text: why }) : null,
        fresh ? h("p", { class: "qm-set-news", text: fresh }) : null,
        pic.note ? h("p", { class: "qm-set-news", text: pic.note }) : null,
        pic.say ? h("p", { class: listed ? "st-say st-say-listed" : "st-say", text: pic.say }) : null,
        listed ? more : null,
        h("p", { class: "st-about", text: full }),
        listed ? null : more,
        facts.length ? h("dl", { class: "st-facts" }, facts) : null)
    );
    if (moved) play(side.firstChild, [{ opacity: 0.4 }, { opacity: 1 }], 160);
    else if (!gfx(def)) play(side.querySelector(".st-now"), POP);
  };

  function count() {
    for (const g of groups) {
      const el = counts.get(g.name);
      if (!el) continue;
      const n = g.items.filter((d) => isChanged(d, g.items)).length;
      el.textContent = n ? String(n) : "";
      el.hidden = !n;
      el.parentNode.setAttribute("aria-label", n ? `${g.name}, ${n} changed` : g.name);
    }
    if (tally) {
      const n = items.filter((d) => isChanged(d, items)).length;
      const any = items.some((d) => defaultOf(d, items) !== undefined);
      tally.textContent = !any ? "" : n ? `${n} changed from default` : "All at default";
      tally.toggleAttribute("data-changed", n > 0);
    }
    if (banner) {
      const hit = items.find((d) => dimmed(d, ctx));
      banner.hidden = !hit;
      banner.lastChild.textContent = hit ? dimWhy(hit, ctx) : "";
    }
  }

  function fill() {
    shape = shapeOf(groups);
    if (!groups.some((g) => g.name === at)) at = groups[0] && groups[0].name;
    bar = tabs(groups.map((g) => ({ id: g.name, name: g.name })), at, (g) => {
      const inBar = bar.el.contains(document.activeElement);
      at = lastGroup = g;
      fillRows();
      if (inBar) focusOn(bar.el.querySelector('[aria-selected="true"]'));
      else if (rows[0]) focusOn(rows[0].stop);
    }, "Settings groups");
    bar.el.dataset.navList = "y";
    counts.clear();
    for (const b of bar.el.children) {
      const c = h("i", { class: "st-count", hidden: true });
      counts.set(b.dataset.tab, c);
      b.prepend(icon(GROUP_ICONS[b.dataset.tab] || "sliders"));
      b.append(c);
    }
    nav.replaceChildren(bar.el);
  }
  const dropRows = () => rows.forEach((r) => r.drop && r.drop());
  function fillRows() {
    dropRows();
    const g = groups.find((x) => x.name === at);
    items = g ? g.items : [];
    const roomy = items.length > 0 && items.length <= (g.name === "Game" ? 7 : 5);
    // Several rows dimmed for one reason share a single notice.
    const dimmable = items.filter((d) => d.dim);
    const shared = dimmable.length > 1 && new Set(dimmable.map((d) => dimWhy(d, ctx))).size === 1;
    banner = shared ? h("div", { class: "st-banner", id: "st-banner", role: "status", hidden: true }, icon(dimmable[0].id.startsWith("audio.") ? "mute" : "info"), h("span")) : null;
    rows = items.map((d) => settingRow(d, ctx, told, { items, roomy, shared }));
    const parts = sectionsOf(items);
    const heads = new Map(parts ? parts.filter((s) => s.title).map((s) => [s.items[0].id, s.title]) : []);
    tally = h("span", { class: "st-tally" });
    const kids = g ? [h("div", { class: "st-head" }, h("h2", { text: g.name }), tally)] : [];
    for (const r of rows) {
      if (heads.has(r.def.id)) kids.push(h("h3", { class: "st-sec", text: heads.get(r.def.id) }));
      if (shared && r.def === dimmable[0]) kids.push(banner);
      kids.push(r.row);
    }
    list.dataset.size = !roomy ? "long" : items.length <= 2 ? "few" : "short";
    list.toggleAttribute("data-full", roomy && items.length >= 5);
    list.toggleAttribute("data-seven", roomy && items.length >= 7);
    list.replaceChildren(...kids);
    box.scrollTop = 0;
    telling = null;
    drawn = "";
    count();
    if (rows[0]) told(rows[0].def);
    else side.replaceChildren();
    requestAnimationFrame(box.sync);
  }
  function refresh() {
    const next = settingGroups(ctx);
    if (shapeOf(next) === shape) {
      rows.forEach((r) => r.sync());
      count();
      if (telling) told(telling);
      return;
    }
    const was = document.activeElement && document.activeElement.closest(".qm-set");
    const id = was && was.dataset.setting;
    groups = next;
    fill();
    fillRows();
    if (id) focusOn((rows.find((r) => r.def.id === id) || rows[0] || {}).stop);
  }
  fill();
  fillRows();
  const offs = [onSettingChange(refresh), onSettingsListed(refresh)];

  const { el, backBtn } = frame({ id: "settings", title: "Settings", kicker, back, keys: [[["↑", "↓"], "Move"], [["←", "→"], "Change"], [["Q", "E"], "Group"], ["R", "Default"], ["Esc", "Back"]] }, nav, box, side);
  restoreKey = el.querySelector(".qm-legend").children[3];
  if (telling) {
    drawn = "";
    told(telling);
  }
  const mine = (el2) => rows.find((r) => r.row.contains(el2));
  return {
    id: "settings",
    el,
    first: () => (rows[0] ? rows[0].stop : backBtn),
    tab: (d) => bar.turn(d),
    turnTo(g) {
      if (g === at || !groups.some((x) => x.name === g)) return;
      bar.set(g);
      at = lastGroup = g;
      fillRows();
      if (rows[0]) focusOn(rows[0].stop);
    },
    gone: () => (offs.forEach((off) => off()), dropRows()),
    keys(ev, code, focus) {
      const r = focus && mine(focus);
      const sideways = code === "ArrowLeft" ? -1 : code === "ArrowRight" ? 1 : 0;
      if (r) {
        if (sideways) {
          ev.preventDefault();
          told(r.def);
          r.turn(sideways);
          return true;
        }
        if ((code === "Enter" || code === "Space") && r.def.type !== "action") {
          ev.preventDefault();
          if (!ev.repeat) r.press();
          return true;
        }
        if ((code === "KeyR" || code === "Delete") && r.base !== undefined) {
          ev.preventDefault();
          if (!ev.repeat && !r.restore()) cue("error");
          return true;
        }
        return false;
      }
      if (focus && bar.el.contains(focus)) {
        const all = focusables(bar.el);
        const d = { ArrowUp: -1, ArrowLeft: -1, ArrowDown: 1, ArrowRight: 1 }[code];
        if (d) {
          ev.preventDefault();
          const to = all[along(all.indexOf(focus), d, all.length)];
          if (to !== focus) to.click();
          return true;
        }
        if (code === "Enter" || code === "Space") {
          ev.preventDefault();
          if (!ev.repeat && rows[0]) focusOn(rows[0].stop);
          return true;
        }
      }
      return false;
    },
  };
}
