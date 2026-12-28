import {
  CONCEPTS,
  DROPS,
  PERSONNEL,
  QB_DEPTHS,
  ALIGNMENT_SHELLS,
  MOTION_WORD,
  ROLE_ORDER,
  alignmentIllegalReason,
  buildAlignment,
  baseFormationFor,
  motionMen,
  motionIllegalReason,
  conceptRoutes,
  protectionFor,
} from "../../qb/js/sim/offense.js";
import { ROUTES, ROUTE_DEPTH, ROUTE_BREAK_PAIR, routeDepthReason, routeBreakReason } from "../../qb/js/sim/routes.js";
import { RUN_TYPES } from "../../qb/js/sim/run-game.js";
import { conceptTargetText } from "./install.js";

// Custom play calls built by the coach: free formation & alignment composition
// for any personnel grouping, all 33 engine pass/action concepts, all 6 run
// types, side-by-side half-field concept pairings, or per-receiver route
// assignments with depth and break-side controls, plus validation with short
// reasons so illegal picks are greyed out rather than silently mutated.

export const SAVED_KEYS = ["Z", "X", "A", "G", "H"];

export const SHELL_ORDER = ["doubles", "flex", "trips", "trey", "wing", "bunch", "nub", "empty", "i", "split"];
export const RUN_ORDER = ["insideZone", "wideZone", "duo", "power", "counter", "draw"];
export const ACTION_ORDER = ["quick", "dropback", "pa", "boot", "rpo", "screen", "run"];

export const ACTIONS = {
  quick: { name: "Quick", family: "quick", blurb: "Fast 1- or 3-step rhythm drop; ball out before the rush arrives." },
  dropback: { name: "Dropback", family: "dropback", blurb: "5-step pocket drop; time for intermediate and deep breaks." },
  pa: { name: "Play-Action", family: "pa", needsBack: true, blurb: "Run fake holds linebackers and buys time for deep shots." },
  boot: { name: "Boot", family: "boot", needsBack: true, blurb: "Run fake one way, quarterback rolls out the other with a flood." },
  rpo: { name: "RPO", family: "rpo", needsBack: true, blurb: "Read a conflict defender on the mesh: hand off or pull and throw." },
  screen: { name: "Screen", family: "screen", blurb: "Invite the rush upfield and throw behind releasing blockers." },
  run: { name: "Run", family: "run", needsBack: true, blurb: "Called handoff with run blocking." },
};

// Every playable non-run concept in the shared engine (33 total).
export const ENGINE_CONCEPTS = Object.entries(CONCEPTS)
  .filter(([k, c]) => c.family !== "run" && k !== "zoneRead")
  .map(([id, c]) => ({
    id,
    name: c.name,
    family: c.family,
    needsBack: c.family === "playaction" || c.family === "rpo" || id === "rbScreen" || id === "texas",
    screen: c.family === "screen",
    rpo: c.family === "rpo",
    boot: !!c.bootSide,
    keyNote: c.keyNote,
    beats: conceptTargetText(id),
  }));

export const CONCEPT_BY_ID = Object.fromEntries(ENGINE_CONCEPTS.map((c) => [c.id, c]));

// Side-by-side half-field pass packages.
export const FRONT_CONCEPTS = {
  smash: { name: "Smash", two: { f1: "hitch", f2: "corner" }, three: { f1: "hitch", f2: "corner", f3: "flat" }, reads: ["f2", "f1", "f3"], blurb: "High-low on the corner: hitch under the corner route." },
  curlFlat: { name: "Curl-Flat", two: { f1: "curl", f2: "flat" }, three: { f1: "curl", f2: "flat", f3: "seam" }, reads: ["f1", "f2", "f3"], blurb: "Stretch the flat defender with a curl and flat." },
  slantFlat: { name: "Slant-Flat", two: { f1: "slant", f2: "flat" }, three: { f1: "slant", f2: "flat", f3: "seam" }, reads: ["f1", "f2", "f3"], blurb: "Quick inside-outside read on the flat defender." },
  stick: { name: "Stick", two: { f1: "go", f2: "stick" }, three: { f1: "go", f2: "stick", f3: "arrow" }, reads: ["f3", "f2", "f1"], blurb: "Quick triangle: clear out, sit on the stick, shoot the flat." },
  flood: { name: "Flood", two: { f1: "go", f2: "sail" }, three: { f1: "go", f2: "sail", f3: "flat" }, reads: ["f1", "f2", "f3"], blurb: "Three levels to the sideline: go, sail, flat." },
  dagger: { name: "Dagger", two: { f1: "daggerDig", f2: "seam" }, three: { f1: "daggerDig", f2: "seam", f3: "flat" }, reads: ["f2", "f1", "f3"], blurb: "Seam clears the safety for the deep dig underneath." },
  snag: { name: "Snag", two: { f1: "corner", f2: "snag" }, three: { f1: "corner", f2: "snag", f3: "flat" }, reads: ["f1", "f2", "f3"], blurb: "Corner, spot sit, and flat triangle." },
  levels: { name: "Levels", two: { f1: "go", f2: "dig" }, three: { f1: "go", f2: "dig", f3: "shallow" }, reads: ["f2", "f3", "f1"], blurb: "High-low in-breakers across the hook defenders." },
  spacing: { name: "Spacing", two: { f1: "hitch", f2: "stick" }, three: { f1: "hitch", f2: "snag", f3: "flat" }, reads: ["f2", "f3", "f1"], blurb: "Horizontal stretch across every underneath zone." },
  verts: { name: "Verts", two: { f1: "go", f2: "bendSeam" }, three: { f1: "go", f2: "bendSeam", f3: "seam" }, reads: ["f2", "f3", "f1"], blurb: "Vertical stress on deep thirds and quarters." },
  doubleSlants: { name: "Double Slant", two: { f1: "slant", f2: "slant" }, three: { f1: "slant", f2: "slant", f3: "flat" }, reads: ["f2", "f1", "f3"], blurb: "Quick double slants attacking man and soft zones." },
  cornerPost: { name: "Corner-Post", two: { f1: "post", f2: "corner" }, three: { f1: "post", f2: "corner", f3: "flat" }, reads: ["f1", "f2", "f3"], blurb: "Split the deep half safety with post and corner." },
  postDig: { name: "Post-Dig", two: { f1: "post", f2: "dig" }, three: { f1: "post", f2: "dig", f3: "shallow" }, reads: ["f1", "f2", "f3"], blurb: "High-low the middle of the field." },
  outSeam: { name: "Out-Seam", two: { f1: "out", f2: "seam" }, three: { f1: "out", f2: "seam", f3: "flat" }, reads: ["f2", "f1", "f3"], blurb: "Seam lifts the hook so the 10-yard out opens." },
};
export const FRONT_ORDER = Object.keys(FRONT_CONCEPTS);

export const BACK_CONCEPTS = {
  // Two-receiver backside pairings (legal in 2×2 and Empty 3×2).
  slantFlat: { name: "Slant-Flat", twoMan: true, routes: { b1: "slant", b2: "flat" }, reads: ["b1", "b2"], blurb: "Backside quick slant-flat." },
  smash: { name: "Smash", twoMan: true, routes: { b1: "hitch", b2: "corner" }, reads: ["b2", "b1"], blurb: "Backside hitch and corner." },
  curlFlat: { name: "Curl-Flat", twoMan: true, routes: { b1: "curl", b2: "flat" }, reads: ["b1", "b2"], blurb: "Backside curl and flat." },
  stick: { name: "Stick", twoMan: true, routes: { b1: "go", b2: "stick" }, reads: ["b2", "b1"], blurb: "Backside go and stick." },
  doubleSlants: { name: "Double Slant", twoMan: true, routes: { b1: "slant", b2: "slant" }, reads: ["b2", "b1"], blurb: "Backside double slants." },
  digShallow: { name: "Drive", twoMan: true, routes: { b1: "dig", b2: "shallow" }, reads: ["b2", "b1"], blurb: "Backside shallow under dig." },
  postWheel: { name: "Post-Wheel", twoMan: true, routes: { b1: "post", b2: "wheel" }, reads: ["b2", "b1"], blurb: "Post clears inside for the backside wheel." },
  verts: { name: "Verts", twoMan: true, routes: { b1: "go", b2: "seam" }, reads: ["b2", "b1"], blurb: "Backside go and seam." },
  // Solo backside ISO routes (legal in any shell with b1 or b2).
  isoSlant: { name: "Solo Slant", twoMan: false, routes: { b1: "slant", b2: "flat" }, reads: ["b1"], blurb: "Single backside slant vs one-on-one." },
  isoGo: { name: "Solo Go", twoMan: false, routes: { b1: "go", b2: "flat" }, reads: ["b1"], blurb: "Single backside fade/go alert." },
  isoDig: { name: "Solo Dig", twoMan: false, routes: { b1: "dig", b2: "shallow" }, reads: ["b1"], blurb: "Single backside dig across the middle." },
  isoComeback: { name: "Solo Comeback", twoMan: false, routes: { b1: "comeback", b2: "flat" }, reads: ["b1"], blurb: "Backside 15-yard comeback on the sideline." },
  isoCurl: { name: "Solo Curl", twoMan: false, routes: { b1: "curl", b2: "flat" }, reads: ["b1"], blurb: "Backside 12-yard curl." },
  isoPost: { name: "Solo Post", twoMan: false, routes: { b1: "post", b2: "shallow" }, reads: ["b1"], blurb: "Backside skinny post." },
  isoShallow: { name: "Solo Drag", twoMan: false, routes: { b1: "shallow", b2: "dig" }, reads: ["b1"], blurb: "Backside shallow cross." },
  isoHitch: { name: "Solo Hitch", twoMan: false, routes: { b1: "hitch", b2: "flat" }, reads: ["b1"], blurb: "Quick 6-yard backside hitch." },
};
export const BACK_ORDER = Object.keys(BACK_CONCEPTS);

export const BACK_JOBS = [
  { id: "checkdown", name: "Checkdown", blurb: "Check protection, then release underneath." },
  { id: "block", name: "Pass pro", blurb: "Stay in to protect." },
  { id: "flat", name: "Flat", blurb: "Immediate release to the flat." },
  { id: "swing", name: "Swing", blurb: "Swing out wide behind the line." },
  { id: "angle", name: "Angle (Texas)", blurb: "Fake out, break back inside under the LB." },
  { id: "wheel", name: "Wheel", blurb: "Out and up the sideline." },
  { id: "seam", name: "Seam", blurb: "Vertical up the hash." },
  { id: "shallow", name: "Shallow", blurb: "Drag underneath across the formation." },
  { id: "screen", name: "Screen", blurb: "Slip out behind releasing linemen." },
  { id: "mesh", name: "Zone mesh", blurb: "Mesh with QB for RPO / handoff." },
];

export const ROUTE_GROUPS = [
  {
    label: "Quick",
    routes: ["slant", "quickOut", "speedOut", "hitch", "stick", "stickOut", "snag", "flat", "arrow", "whip", "shallow", "swing", "bubble", "screen", "shovel"],
  },
  {
    label: "Intermediate",
    routes: ["out", "curl", "comeback", "dig", "daggerDig", "basic", "sail", "glance", "deepCross", "angle", "meshHigh", "meshLow"],
  },
  {
    label: "Deep",
    routes: ["go", "fade", "seam", "bendSeam", "post", "corner", "wheel", "outUp", "sluggo"],
  },
  {
    label: "Back / Block",
    routes: ["checkdown", "block", "stalk", "mesh"],
  },
];
export const ALL_ROUTE_KEYS = ROUTE_GROUPS.flatMap((g) => g.routes);

const NOT_A_ROUTE = new Set(["block", "mesh", "stalk"]);
const SCREEN_ROUTES = new Set(["screen", "bubble"]);

// Words spoken over the radio for every route — every word verified in both
// coach (`c.*`) and QB relay (`r.*`) voice clips in qb/audio/manifest.json.
const SPOKEN_ROUTE = {
  go: "Go",
  fade: "Fade",
  seam: "Seam",
  bendSeam: "Seam",
  slant: "Slant",
  quickOut: "Quick Out",
  out: "Out",
  sail: "Sail",
  hitch: "Hitch",
  curl: "Curl",
  comeback: "Comeback",
  dig: "Dig",
  daggerDig: "Dig",
  shallow: "Drag",
  meshHigh: "Mesh",
  meshLow: "Mesh",
  post: "Post",
  corner: "Corner",
  flat: "Flat",
  arrow: "Arrow",
  stick: "Stick",
  stickOut: "Stick",
  snag: "Snag",
  wheel: "Wheel",
  swing: "Swing",
  checkdown: "Check",
  shovel: "Shovel",
  angle: "Angle",
  deepCross: "Cross",
  basic: "Dig",
  outUp: "Out and Up",
  sluggo: "Sluggo",
  speedOut: "Speed Out",
  whip: "Whip",
  glance: "Glance",
  bubble: "Bubble",
  screen: "Screen",
  stalk: "Block",
  mesh: "Zone",
  block: "Block",
};

const SPOKEN_SHELL = {
  doubles: "Doubles",
  flex: "Flex",
  trips: "Trips",
  trey: "Trey",
  wing: "Wing",
  bunch: "Bunch",
  nub: "Nub",
  empty: "Empty",
  i: "I",
  split: "Split",
};

export function isCustomCall(call) {
  return !!(call && call.custom);
}

export function customFormDef(call) {
  const c = call.custom;
  return buildAlignment({
    personnel: call.personnel,
    shell: c.shell,
    qb: c.qb,
    condensed: !!c.condensed,
    backSide: c.backSide ?? -1,
  });
}

// Effective routes, read progression, hot receiver and protection overrides as
// the engine actually runs this custom call (mirrors engine.js applyConcept).
export function effectiveCustomPlan(call) {
  const c = call.custom;
  const formDef = customFormDef(call);
  const routes = {};
  for (const sk of formDef.skill) {
    const rk = c.routes && c.routes[sk.role];
    routes[sk.role] = rk && ROUTES[rk] ? rk : "checkdown";
  }
  const lockedBy = {};
  if (c.action !== "run" && c.action !== "rpo" && c.action !== "screen") {
    if (call.protection === "max") {
      if (routes.rb && routes.rb !== "block" && routes.rb !== "mesh") {
        routes.rb = "block";
        lockedBy.rb = "max";
      }
      const te = ["f2", "b2", "f3"]
        .map((role) => formDef.skill.find((s) => s.role === role))
        .find((s) => s && s.pos === "TE" && s.align === "inline" && routes[s.role] !== "block");
      if (te) {
        routes[te.role] = "block";
        lockedBy[te.role] = "max";
      }
    } else if (call.protection === "scat" && routes.rb === "checkdown") {
      routes.rb = "swing";
      lockedBy.rb = "scat";
    } else if (call.protection !== "scat") {
      const underneath = (key) => !!ROUTES[key] && (!!ROUTES[key].check || ROUTES[key].depth === "short");
      if (!formDef.skill.some((s) => underneath(routes[s.role]))) {
        const kept = (pos) => formDef.skill.find((s) => s.pos === pos && routes[s.role] === "block");
        const outlet = kept("RB") || kept("FB");
        if (outlet) {
          routes[outlet.role] = "checkdown";
          lockedBy[outlet.role] = "check";
        }
      }
    }
  }
  const reads = [];
  if (c.action !== "run") {
    const seen = new Set();
    const push = (r) => {
      if (seen.has(r) || !routes[r] || NOT_A_ROUTE.has(routes[r])) return;
      seen.add(r);
      reads.push(r);
    };
    for (const r of c.reads || []) push(r);
    for (const r of ROLE_ORDER) push(r);
  }
  const hot = c.action === "run"
    ? null
    : c.hot && routes[c.hot] && !NOT_A_ROUTE.has(routes[c.hot])
      ? c.hot
      : reads[0] || null;
  return { routes, reads, hot, lockedBy };
}

export function hasBackfieldBackDef(formDef) {
  return formDef.skill.some((s) => s.role === "rb");
}

function twoBacksideReceivers(formDef) {
  return formDef.skill.some((s) => s.role === "b1") && formDef.skill.some((s) => s.role === "b2" && s.align !== "fullback" && s.align !== "gunBack" && s.align !== "splitBack" && s.align !== "offsetBack");
}

// ---------------------------------------------------------------- legality
// Every legality function returns null if the pick is legal, or a concise
// few-word reason if not. The UI greys out illegal picks with this reason and
// never silently mutates another field.

export function personnelIllegalReason(call, personnel, hurryLock = null) {
  const p = String(personnel);
  if (!PERSONNEL[p]) return "Unknown personnel";
  if (hurryLock && p !== hurryLock) return "Hurry-up locks personnel";
  if (!call.custom) return null;
  const err = alignmentIllegalReason({ personnel: p, shell: call.custom.shell, qb: call.custom.qb });
  if (err) return err;
  return null;
}

export function shellIllegalReason(call, shell) {
  const c = call.custom;
  const err = alignmentIllegalReason({ personnel: call.personnel, shell, qb: c.qb });
  if (err) return err;
  if (shell === "empty" && ACTIONS[c.action] && ACTIONS[c.action].needsBack) return `No back in Empty for ${ACTIONS[c.action].name}`;
  return null;
}

export function qbIllegalReason(call, qb) {
  const c = call.custom;
  const err = alignmentIllegalReason({ personnel: call.personnel, shell: c.shell, qb });
  if (err) return err;
  if (qb === "center" && call.motion === "orbit") return "Orbit needs Gun or Pistol";
  return null;
}

export function backSideIllegalReason(call) {
  const c = call.custom;
  return alignmentIllegalReason({ personnel: call.personnel, shell: c.shell, qb: c.qb, backSide: 1 });
}

export function actionIllegalReason(call, action) {
  const spec = ACTIONS[action];
  if (!spec) return "Unknown action";
  const formDef = customFormDef(call);
  if (spec.needsBack && !hasBackfieldBackDef(formDef)) return "No back in Empty";
  return null;
}

export function conceptIllegalReason(call, conceptKey) {
  const info = CONCEPT_BY_ID[conceptKey];
  if (!info) return "Unknown concept";
  const formDef = customFormDef(call);
  if (info.needsBack && !hasBackfieldBackDef(formDef)) return "Needs a back in the backfield";
  if (conceptKey === "teScreen" && !formDef.skill.some((s) => s.pos === "TE")) return "Needs a tight end";
  if (conceptKey === "shovel" && !formDef.skill.some((s) => s.pos === "TE" || s.pos === "FB")) return "Needs a tight end or fullback";
  return null;
}

export function backPairIllegalReason(call, pairKey) {
  const p = BACK_CONCEPTS[pairKey];
  if (!p) return "Unknown backside concept";
  const formDef = customFormDef(call);
  if (p.twoMan && !twoBacksideReceivers(formDef)) return "Needs 2 backside receivers";
  return null;
}

const BACKFIELD_ROUTES = new Set(["checkdown", "block", "flat", "arrow", "swing", "angle", "wheel", "seam", "shallow", "screen", "shovel", "hitch", "stick", "stickOut", "snag", "quickOut", "out", "slant", "mesh"]);

export function routeIllegalReason(call, role, routeKey) {
  if (!ROUTES[routeKey]) return "Unknown route";
  const c = call.custom;
  const formDef = customFormDef(call);
  const man = formDef.skill.find((s) => s.role === role);
  if (!man) return "Role not in formation";
  if (c.action === "run") {
    if (role === "rb" && routeKey !== "mesh") return "RB takes handoff on runs";
    if (role !== "rb" && routeKey !== "stalk" && routeKey !== "block") return "Receivers block on runs";
    return null;
  }
  if (routeKey === "stalk" && c.action !== "screen" && c.action !== "rpo") return "Stalk is for runs, screens and RPOs";
  if (routeKey === "mesh") {
    if (c.action !== "rpo") return "Mesh is for RPOs and runs";
    if (role !== "rb") return "Only the RB meshes with QB";
    return null;
  }
  if (c.action === "rpo" && role === "rb" && routeKey !== "mesh") return "RB must mesh on an RPO";
  if (role === "rb" && !BACKFIELD_ROUTES.has(routeKey)) return "Wideout/slot route only";
  if (routeKey === "checkdown" && man.pos !== "RB" && man.pos !== "FB" && man.pos !== "TE") return "Backs or TE only";
  if (routeKey === "screen" && c.action !== "screen") return "Needs Screen action";
  if (routeKey === "shovel" && man.pos !== "TE" && man.pos !== "FB" && man.pos !== "RB") return "Shovel is for TE or back";
  if (routeKey === "screen" && man.pos === "WR" && man.align === "wide") return "Use Bubble for wide WR screen";
  if (routeKey === "bubble" && man.onBall) return "Bubble needs off-ball receiver";
  // A screen play must keep at least one screen or bubble target.
  if (c.action === "screen" && !SCREEN_ROUTES.has(routeKey)) {
    const others = Object.entries(c.routes).some(([r, rk]) => r !== role && SCREEN_ROUTES.has(rk));
    if (!others) return "Screen needs a screen target";
  }
  // A non-run pass play must keep at least one eligible receiver running a route.
  if (NOT_A_ROUTE.has(routeKey)) {
    const otherRoutes = formDef.skill.some((sk) => sk.role !== role && !NOT_A_ROUTE.has(c.routes[sk.role]));
    if (!otherRoutes) return "Pass needs at least one route";
  }
  return null;
}

export function customMotionIllegalReason(call, type, role = null) {
  if (!type || type === "none") return null;
  const formDef = customFormDef(call);
  return motionIllegalReason(formDef, type, role);
}

export function customProtectionIllegalReason(call, prot) {
  const c = call.custom;
  if (c.action === "run") return "Run blocking";
  if (c.action === "rpo") return "RPO uses run blocking";
  if (c.action === "screen") return "Screen releases the line";
  if (prot === "weak" || prot === "strong") return null;
  const formDef = customFormDef(call);
  if (prot === "scat") {
    if (!hasBackfieldBackDef(formDef)) return "No back in Empty";
    if (c.routes.rb !== "checkdown") return "RB isn't on checkdown";
    return null;
  }
  if (prot === "max") {
    const canKeepRb = hasBackfieldBackDef(formDef) && c.routes.rb && c.routes.rb !== "block" && c.routes.rb !== "mesh";
    const canKeepTe = formDef.skill.some((s) => s.pos === "TE" && s.align === "inline" && c.routes[s.role] !== "block");
    if (!canKeepRb && !canKeepTe) return "No back or inline TE left to keep in";
    const kept = new Set();
    if (canKeepRb) kept.add("rb");
    const te = ["f2", "b2", "f3"].map((r) => formDef.skill.find((s) => s.role === r)).find((s) => s && s.pos === "TE" && s.align === "inline" && c.routes[s.role] !== "block");
    if (te) kept.add(te.role);
    const outAfter = formDef.skill.filter((s) => !kept.has(s.role) && !NOT_A_ROUTE.has(c.routes[s.role])).length;
    if (outAfter < 1) return "Leaves nobody in a route";
    return null;
  }
  return "Unknown protection";
}

export function validateCustomCall(call) {
  const errors = [];
  if (!call || !call.custom) return { ok: false, errors: ["Not a custom call"] };
  const c = call.custom;
  const aErr = alignmentIllegalReason({ personnel: call.personnel, shell: c.shell, qb: c.qb });
  if (aErr) errors.push(aErr);
  if (errors.length) return { ok: false, errors };
  const formDef = customFormDef(call);
  const actErr = actionIllegalReason(call, c.action);
  if (actErr) errors.push(actErr);
  if (call.motion && call.motion !== "none") {
    const mErr = motionIllegalReason(formDef, call.motion, call.motionRole);
    if (mErr) errors.push(mErr);
  }
  if (c.action === "run") {
    if (!RUN_TYPES[c.runType]) errors.push("Unknown run type");
  } else {
    if (c.action === "rpo" && !RUN_TYPES[c.runType]) errors.push("Unknown RPO run type");
    if (c.action === "rpo" && c.routes.rb !== "mesh") errors.push("RPO requires RB on Zone mesh");
    let routesOut = 0;
    let screens = 0;
    for (const sk of formDef.skill) {
      const rk = c.routes[sk.role];
      if (!ROUTES[rk]) errors.push(`Missing route for ${sk.label}`);
      else {
        const rErr = routeIllegalReason(call, sk.role, rk);
        if (rErr) errors.push(`${sk.label}: ${rErr}`);
        if (!NOT_A_ROUTE.has(rk)) routesOut += 1;
        if (SCREEN_ROUTES.has(rk)) screens += 1;
      }
    }
    if (routesOut < 1) errors.push("Pass needs at least one route");
    if (c.action === "screen" && screens < 1) errors.push("Screen needs a screen or bubble route");
    if (!["rpo", "screen"].includes(c.action)) {
      const pErr = customProtectionIllegalReason(call, call.protection);
      if (pErr) errors.push(pErr);
    }
  }
  return { ok: errors.length === 0, errors };
}

// ---------------------------------------------------------------- builders & templates

export function deriveDropKey(action, qb, conceptKey = null) {
  const gun = qb !== "center";
  if (action === "run") return "handoff";
  if (action === "rpo") return conceptKey === "shovel" ? "shovel" : "rpo";
  if (action === "screen") return "screenDrift";
  if (action === "boot") return "paBoot";
  if (action === "pa") {
    if (conceptKey && CONCEPTS[conceptKey] && CONCEPTS[conceptKey].drop) {
      return CONCEPTS[conceptKey].drop[gun ? "gun" : "center"];
    }
    return "paShot";
  }
  if (action === "quick") return gun ? "gun1" : "uc3";
  if (conceptKey && CONCEPTS[conceptKey] && CONCEPTS[conceptKey].drop) {
    return CONCEPTS[conceptKey].drop[gun ? "gun" : "center"];
  }
  return gun ? "gun5" : "uc5";
}

function defaultReadsFor(formDef, routes, preferred = []) {
  const roles = new Set(formDef.skill.map((s) => s.role));
  const out = [];
  const push = (r) => {
    if (roles.has(r) && !out.includes(r) && routes[r] && !NOT_A_ROUTE.has(routes[r])) out.push(r);
  };
  for (const r of preferred) push(r);
  // Put non-checkdown routes ahead of checkdown.
  for (const r of ROLE_ORDER) if (routes[r] !== "checkdown") push(r);
  for (const r of ROLE_ORDER) push(r);
  return out;
}

function defaultHotFor(reads, routes) {
  const short = reads.find((r) => ROUTES[routes[r]] && (ROUTES[routes[r]].quick || ROUTES[routes[r]].depth === "short"));
  return short || reads[0] || null;
}

function actionFromConcept(conceptKey) {
  const c = CONCEPTS[conceptKey];
  if (!c) return "dropback";
  if (c.family === "run") return "run";
  if (c.family === "rpo") return "rpo";
  if (c.family === "screen") return "screen";
  if (c.bootSide) return "boot";
  if (c.family === "playaction") return "pa";
  if (c.family === "quick") return "quick";
  return "dropback";
}

// Reconcile routes/reads/hot when changing formation shell within the builder
// without altering user intent: keeps every matching role's route and fills any
// newly created role cleanly.
export function syncCustomToForm(call) {
  const c = { ...call.custom, routes: { ...call.custom.routes }, routeMods: { ...(call.custom.routeMods || {}) } };
  const formDef = buildAlignment({ personnel: call.personnel, shell: c.shell, qb: c.qb, condensed: !!c.condensed, backSide: c.backSide ?? -1 });
  const roles = new Set(formDef.skill.map((s) => s.role));
  const nextRoutes = {};
  const nextMods = {};
  for (const sk of formDef.skill) {
    if (c.action === "run") {
      nextRoutes[sk.role] = sk.role === "rb" ? "mesh" : sk.pos === "WR" ? "stalk" : "block";
    } else if (c.action === "rpo" && sk.role === "rb") {
      nextRoutes[sk.role] = "mesh";
    } else if (c.routes[sk.role] && ROUTES[c.routes[sk.role]]) {
      nextRoutes[sk.role] = c.routes[sk.role];
      if (c.routeMods[sk.role]) nextMods[sk.role] = { ...c.routeMods[sk.role] };
    } else {
      nextRoutes[sk.role] = sk.role === "rb" ? "checkdown" : sk.role === "f3" ? "flat" : sk.role === "b2" ? "shallow" : "go";
    }
  }
  // Ensure at least one route on a pass call.
  if (c.action !== "run" && !Object.values(nextRoutes).some((rk) => !NOT_A_ROUTE.has(rk))) {
    const first = formDef.skill.find((s) => s.role !== "rb") || formDef.skill[0];
    nextRoutes[first.role] = "slant";
  }
  c.routes = nextRoutes;
  c.routeMods = nextMods;
  c.reads = c.action === "run" ? [] : defaultReadsFor(formDef, nextRoutes, (c.reads || []).filter((r) => roles.has(r)));
  c.hot = c.action === "run" ? null : c.hot && roles.has(c.hot) && !NOT_A_ROUTE.has(nextRoutes[c.hot]) ? c.hot : defaultHotFor(c.reads, nextRoutes);
  const next = {
    ...call,
    formation: baseFormationFor({ personnel: call.personnel, shell: c.shell, qb: c.qb }),
    custom: c,
  };
  if (c.mode === "concept" && c.concept && conceptIllegalReason(next, c.concept)) {
    next.custom = { ...next.custom, mode: "routes", concept: null };
  }
  if (next.custom.action !== "run") {
    for (const sk of formDef.skill) {
      const rk = next.custom.routes[sk.role];
      if (routeIllegalReason(next, sk.role, rk)) {
        const fallback = sk.role === "rb" ? (next.custom.action === "rpo" ? "mesh" : "checkdown") : "flat";
        next.custom.routes[sk.role] = fallback;
        delete next.custom.routeMods[sk.role];
      }
    }
    next.custom.reads = defaultReadsFor(formDef, next.custom.routes, next.custom.reads);
    next.custom.hot = next.custom.hot && roles.has(next.custom.hot) && !NOT_A_ROUTE.has(next.custom.routes[next.custom.hot])
      ? next.custom.hot
      : defaultHotFor(next.custom.reads, next.custom.routes);
  }
  if (next.motion && next.motion !== "none" && motionIllegalReason(formDef, next.motion, next.motionRole)) {
    // Only cleared when switching formations makes the old motion role vanish.
    const valid = formDef.skill.find((s) => !motionIllegalReason(formDef, next.motion, s.role));
    next.motionRole = valid ? valid.role : null;
    if (!valid) next.motion = "none";
  }
  return next;
}

const ALIGN_SHELL_PREF = ["doubles", "trey", "trips", "wing", "bunch", "flex", "nub", "i", "split", "empty"];
const ALIGN_QB_LABELS = { center: "Under Center", pistol: "Pistol", gun: "Shotgun" };

// Switch personnel, QB depth, or shell cleanly without forcing a hidden
// order-of-operations click puzzle (e.g. changing 21 I-Form -> 11 personnel
// automatically adjusts shell I-Form -> Doubles and reports the switch).
// Never overrides hurry-up personnel lock and never changes personnel when
// only a shell was requested.
export function resolveAlignmentSwitch(call, patch, hurryLock = null) {
  if (!call || !call.custom) return { ok: false, reason: "Not a custom call", notes: [] };
  const c = call.custom;
  const targetP = patch.personnel ?? call.personnel;
  if (!PERSONNEL[targetP]) return { ok: false, reason: "Unknown personnel", notes: [] };
  if (hurryLock && targetP !== hurryLock) return { ok: false, reason: "Hurry-up locks personnel", notes: [] };

  const wantsShell = patch.shell !== undefined && patch.shell !== c.shell;
  let nextShell = patch.shell ?? c.shell;
  let nextQb = patch.qb ?? c.qb;
  const needsBack = !!(ACTIONS[c.action] && ACTIONS[c.action].needsBack);
  const notes = [];

  const shellOk = (p, sh, q) => !alignmentIllegalReason({ personnel: p, shell: sh, qb: q }) && !(sh === "empty" && needsBack);

  if (!shellOk(targetP, nextShell, nextQb)) {
    if (wantsShell) {
      // Clicking a shell (e.g. Empty from Under Center, or I-Form from 21 Gun)
      // may adjust QB depth within the same personnel, never personnel itself.
      if (nextShell === "empty" && needsBack) {
        return { ok: false, reason: `No back in Empty for ${ACTIONS[c.action].name}`, notes: [] };
      }
      const altQb = ["gun", "center", "pistol"].find((q) => shellOk(targetP, nextShell, q));
      if (!altQb) {
        return { ok: false, reason: alignmentIllegalReason({ personnel: targetP, shell: nextShell, qb: nextQb }) || "Illegal shell", notes: [] };
      }
      nextQb = altQb;
      notes.push(`switched QB to ${ALIGN_QB_LABELS[altQb]}`);
    } else {
      // Clicking personnel or QB depth picks the closest legal shell for that request.
      const altShell = ALIGN_SHELL_PREF.find((sh) => shellOk(targetP, sh, nextQb));
      if (altShell) {
        if (altShell !== c.shell) notes.push(`switched shell from ${ALIGNMENT_SHELLS[c.shell].name} to ${ALIGNMENT_SHELLS[altShell].name}`);
        nextShell = altShell;
      } else {
        let found = null;
        for (const q of [nextQb, "gun", "center", "pistol"]) {
          const sh = ALIGN_SHELL_PREF.find((s) => shellOk(targetP, s, q));
          if (sh) {
            found = { sh, q };
            break;
          }
        }
        if (!found) {
          return { ok: false, reason: alignmentIllegalReason({ personnel: targetP, shell: nextShell, qb: nextQb }) || "Illegal alignment", notes: [] };
        }
        if (found.sh !== c.shell) notes.push(`switched shell from ${ALIGNMENT_SHELLS[c.shell].name} to ${ALIGNMENT_SHELLS[found.sh].name}`);
        if (found.q !== nextQb) notes.push(`switched QB to ${ALIGN_QB_LABELS[found.q]}`);
        nextShell = found.sh;
        nextQb = found.q;
      }
    }
  }

  let nextMotion = call.motion;
  let nextMotionRole = call.motionRole;
  if (nextQb === "center" && nextMotion === "orbit") {
    nextMotion = "none";
    nextMotionRole = null;
    notes.push("cleared Orbit motion");
  }

  let next = syncCustomToForm({
    ...call,
    personnel: targetP,
    motion: nextMotion,
    motionRole: nextMotionRole,
    custom: { ...c, shell: nextShell, qb: nextQb },
  });

  if (next.motion !== call.motion && nextMotion === call.motion && call.motion !== "none") {
    notes.push(`cleared ${MOTION_WORD[call.motion] || call.motion} motion`);
  }
  if (!["run", "rpo", "screen"].includes(next.custom.action) && customProtectionIllegalReason(next, next.protection)) {
    next = { ...next, protection: "weak" };
    notes.push("reset protection to Slide Weak");
  }

  return { ok: true, call: next, switchedShell: nextShell !== c.shell ? nextShell : null, switchedQb: nextQb !== c.qb ? nextQb : null, notes };
}

export function applyConceptTemplate(call, conceptKey) {
  const c = CONCEPTS[conceptKey];
  if (!c) return call;
  const formDef = customFormDef(call);
  const routes = { ...conceptRoutes(conceptKey, formDef) };
  const action = actionFromConcept(conceptKey);
  // Keep concept templates legal across every alignment shell (e.g. an on-ball
  // slot cannot run a bubble screen; a WR slot gets flat instead of checkdown;
  // shovel option hands the crossing shovel route to a TE/FB).
  for (const sk of formDef.skill) {
    if (routes[sk.role] === "bubble" && sk.onBall) {
      if (action === "screen") {
        const off = formDef.skill.find((s) => !s.onBall && s.role !== "rb" && !SCREEN_ROUTES.has(routes[s.role]));
        routes[sk.role] = "stalk";
        if (off) routes[off.role] = "bubble";
        else if (routes.rb !== undefined) routes.rb = "screen";
      } else {
        routes[sk.role] = "flat";
      }
    } else if (routes[sk.role] === "checkdown" && sk.pos === "WR") {
      routes[sk.role] = "flat";
    } else if (routes[sk.role] === "shovel" && sk.pos === "WR") {
      routes[sk.role] = "stalk";
    }
  }
  if (conceptKey === "shovel" && !formDef.skill.some((s) => routes[s.role] === "shovel")) {
    const carrier = formDef.skill.find((s) => s.pos === "TE" || s.pos === "FB");
    if (carrier) routes[carrier.role] = "shovel";
  }
  const reads = defaultReadsFor(formDef, routes, c.reads || []);
  const hot = c.hot && routes[c.hot] && !NOT_A_ROUTE.has(routes[c.hot]) ? c.hot : defaultHotFor(reads, routes);
  const runType = conceptKey === "rpoSlants" ? "wideZone" : "insideZone";
  const next = {
    ...call,
    play: "custom",
    protection: action === "run" || action === "rpo" || action === "screen" ? "weak" : call.protection,
    custom: {
      ...call.custom,
      mode: "concept",
      concept: conceptKey,
      action,
      bootSide: c.bootSide || 1,
      runType,
      routes,
      routeMods: {},
      reads,
      hot,
      name: "",
    },
  };
  if (customProtectionIllegalReason(next, next.protection)) next.protection = "weak";
  return next;
}

export function applyHalfFieldTemplate(call, { frontPair = call.custom.frontPair || "smash", backPair = call.custom.backPair || "slantFlat", backJob = call.custom.backJob || "checkdown" } = {}) {
  const formDef = customFormDef(call);
  const hasF3 = formDef.skill.some((s) => s.role === "f3");
  const front = FRONT_CONCEPTS[frontPair] || FRONT_CONCEPTS.smash;
  const back = BACK_CONCEPTS[backPair] || BACK_CONCEPTS.isoSlant;
  const fMap = hasF3 ? front.three : front.two;
  const action = call.custom.action === "run" || call.custom.action === "screen" ? "dropback" : call.custom.action;
  const routes = {};
  for (const sk of formDef.skill) {
    if (sk.role === "rb") routes.rb = action === "rpo" ? "mesh" : ROUTES[backJob] && backJob !== "screen" ? backJob : "checkdown";
    else if (sk.role.startsWith("f")) routes[sk.role] = fMap[sk.role] || "flat";
    else if (sk.role.startsWith("b")) {
      if (sk.align === "fullback" || sk.align === "gunBack" || sk.align === "splitBack" || sk.align === "offsetBack") routes[sk.role] = "flat";
      else routes[sk.role] = back.routes[sk.role] || "slant";
    }
  }
  if (action === "rpo" && routes.rb !== undefined) routes.rb = "mesh";
  const reads = defaultReadsFor(formDef, routes, [...front.reads, ...back.reads, "rb"]);
  const next = {
    ...call,
    play: "custom",
    custom: {
      ...call.custom,
      mode: "pair",
      concept: null,
      frontPair,
      backPair,
      backJob: routes.rb || backJob,
      action,
      routes,
      routeMods: {},
      reads,
      hot: defaultHotFor(reads, routes),
      name: "",
    },
  };
  if (action !== "rpo" && action !== "screen" && customProtectionIllegalReason(next, next.protection)) next.protection = "weak";
  return next;
}

export function applyRunTemplate(call, runType = "insideZone", side = null) {
  const formDef = customFormDef(call);
  const routes = {};
  for (const sk of formDef.skill) {
    routes[sk.role] = sk.role === "rb" ? "mesh" : sk.pos === "WR" ? "stalk" : "block";
  }
  return {
    ...call,
    play: "custom",
    protection: "weak",
    tag: side || (call.tag === "weak" ? "weak" : "strong"),
    custom: {
      ...call.custom,
      mode: "run",
      concept: null,
      action: "run",
      runType: RUN_TYPES[runType] ? runType : "insideZone",
      routes,
      routeMods: {},
      reads: [],
      hot: null,
      name: "",
    },
  };
}

export function applyActionChange(call, action) {
  if (actionIllegalReason(call, action)) return call;
  if (action === "run") return applyRunTemplate(call, call.custom.runType || "insideZone");
  const formDef = customFormDef(call);
  const routes = { ...call.custom.routes };
  const routeMods = { ...(call.custom.routeMods || {}) };
  // Coming from a run: give everyone a playable starting route skeleton.
  if (call.custom.action === "run") {
    const base = conceptRoutes(action === "screen" ? "rbScreen" : action === "rpo" ? "rpo" : action === "boot" ? "paBoot" : action === "pa" ? "paCrossers" : action === "quick" ? "slantFlat" : "curlFlat", formDef);
    for (const sk of formDef.skill) routes[sk.role] = base[sk.role] || "checkdown";
  } else if (action === "rpo") {
    if (routes.rb !== undefined) routes.rb = "mesh";
  } else if (action === "screen") {
    if (!Object.values(routes).some((rk) => SCREEN_ROUTES.has(rk))) {
      if (routes.rb !== undefined) routes.rb = "screen";
      else {
        const slot = formDef.skill.find((s) => !s.onBall) || formDef.skill[0];
        routes[slot.role] = "bubble";
      }
    }
  }
  if (action !== "rpo" && routes.rb === "mesh") {
    routes.rb = "checkdown";
    delete routeMods.rb;
  }
  if (action !== "screen") {
    for (const sk of formDef.skill) {
      const rk = routes[sk.role];
      if (rk === "screen" || (rk === "stalk" && action !== "rpo")) {
        routes[sk.role] = sk.role === "rb" ? (action === "rpo" ? "mesh" : "checkdown") : "flat";
        delete routeMods[sk.role];
      }
    }
  }
  const reads = action === "screen"
    ? defaultReadsFor(formDef, routes, [Object.keys(routes).find((r) => SCREEN_ROUTES.has(routes[r]))].filter(Boolean))
    : defaultReadsFor(formDef, routes, call.custom.reads || []);
  const dropConcept = call.custom.mode === "concept" && call.custom.concept && ["pa", "boot", "rpo", "screen"].includes(actionFromConcept(call.custom.concept)) && action !== actionFromConcept(call.custom.concept);
  const next = {
    ...call,
    tag: "none",
    custom: {
      ...call.custom,
      action,
      mode: call.custom.mode === "run" || dropConcept ? "routes" : call.custom.mode,
      concept: call.custom.mode === "run" || dropConcept ? null : call.custom.concept,
      routes,
      routeMods,
      reads,
      hot: defaultHotFor(reads, routes),
      name: "",
    },
  };
  if (action !== "rpo" && action !== "screen" && customProtectionIllegalReason(next, next.protection)) next.protection = "weak";
  return next;
}

export function setCustomRoute(call, role, routeKey) {
  if (routeIllegalReason(call, role, routeKey)) return call;
  const formDef = customFormDef(call);
  const routes = { ...call.custom.routes, [role]: routeKey };
  const routeMods = { ...(call.custom.routeMods || {}) };
  // Clear stale depth override if the new route doesn't support it or clamp into bounds.
  if (routeMods[role]) {
    const prev = routeMods[role];
    const spec = ROUTE_DEPTH[routeKey];
    const nextMod = {};
    if (spec && Number.isFinite(prev.depth)) nextMod.depth = Math.max(spec.min, Math.min(spec.max, prev.depth));
    if (prev.side === -1 || prev.side === 1) nextMod.side = prev.side;
    if (Object.keys(nextMod).length) routeMods[role] = nextMod;
    else delete routeMods[role];
  }
  const reads = defaultReadsFor(formDef, routes, call.custom.reads || []);
  const hot = call.custom.hot && !NOT_A_ROUTE.has(routes[call.custom.hot]) ? call.custom.hot : defaultHotFor(reads, routes);
  const next = {
    ...call,
    custom: {
      ...call.custom,
      mode: "routes",
      concept: null,
      routes,
      routeMods,
      reads,
      hot,
      name: "",
    },
  };
  if (!["run", "rpo", "screen"].includes(next.custom.action) && customProtectionIllegalReason(next, next.protection)) next.protection = "weak";
  return next;
}

export function stepRouteDepth(call, role, delta) {
  const rk = call.custom.routes[role];
  const spec = ROUTE_DEPTH[rk];
  if (!spec) return call;
  const cur = (call.custom.routeMods && call.custom.routeMods[role] && Number.isFinite(call.custom.routeMods[role].depth)) ? call.custom.routeMods[role].depth : spec.base;
  const nextDepth = Math.max(spec.min, Math.min(spec.max, cur + delta));
  const routeMods = { ...(call.custom.routeMods || {}) };
  const prev = routeMods[role] || {};
  if (nextDepth === spec.base) {
    const rest = { ...prev };
    delete rest.depth;
    if (Object.keys(rest).length) routeMods[role] = rest;
    else delete routeMods[role];
  } else {
    routeMods[role] = { ...prev, depth: nextDepth };
  }
  return { ...call, custom: { ...call.custom, routeMods } };
}

export function flipRouteBreak(call, role) {
  const formDef = customFormDef(call);
  const man = formDef.skill.find((s) => s.role === role);
  if (!man) return call;
  const rk = call.custom.routes[role];
  const isBack = man.pos === "RB" || man.pos === "FB";
  if (routeBreakReason(rk, isBack)) return call;
  if (isBack) {
    const routeMods = { ...(call.custom.routeMods || {}) };
    const prev = routeMods[role] || {};
    const defaultSide = (man.side ?? 1) * call.dir;
    const curSide = prev.side === -1 || prev.side === 1 ? prev.side : defaultSide;
    routeMods[role] = { ...prev, side: -curSide };
    return { ...call, custom: { ...call.custom, routeMods } };
  }
  const pair = ROUTE_BREAK_PAIR[rk];
  if (!pair || !ROUTES[pair.opposite]) return call;
  if (routeIllegalReason(call, role, pair.opposite)) return call;
  // Carry custom depth cleanly onto the counterpart route.
  const prevMod = call.custom.routeMods && call.custom.routeMods[role];
  let next = setCustomRoute(call, role, pair.opposite);
  if (prevMod && Number.isFinite(prevMod.depth) && ROUTE_DEPTH[pair.opposite]) {
    const spec = ROUTE_DEPTH[pair.opposite];
    const d = Math.max(spec.min, Math.min(spec.max, prevMod.depth));
    next = { ...next, custom: { ...next.custom, routeMods: { ...next.custom.routeMods, [role]: { ...(next.custom.routeMods[role] || {}), depth: d } } } };
  }
  return next;
}

export function moveReadOrder(call, role, step) {
  const effReads = effectiveCustomPlan(call).reads;
  const ei = effReads.indexOf(role);
  if (ei < 0) return call;
  const ej = Math.max(0, Math.min(effReads.length - 1, ei + step));
  if (ei === ej) return call;
  const other = effReads[ej];
  const reads = [...(call.custom.reads || [])];
  if (!reads.includes(role)) reads.push(role);
  if (!reads.includes(other)) reads.push(other);
  const i = reads.indexOf(role);
  const j = reads.indexOf(other);
  [reads[i], reads[j]] = [reads[j], reads[i]];
  return { ...call, custom: { ...call.custom, reads } };
}

export function setHotRole(call, role) {
  if (!call.custom.routes[role] || NOT_A_ROUTE.has(call.custom.routes[role])) return call;
  return { ...call, custom: { ...call.custom, hot: role } };
}

// Map an existing canonical formation key to its `{ shell, qb, backSide }` so
// pressing `B` from the play sheet seeds the builder from the exact live call.
const FORM_TO_CUSTOM = {
  gunDoubles: { shell: "doubles", qb: "gun", backSide: 1 },
  gunTrips: { shell: "trips", qb: "gun", backSide: -1 },
  gunTrey: { shell: "trey", qb: "gun", backSide: -1 },
  gunBunch: { shell: "bunch", qb: "gun", backSide: -1 },
  gunEmpty: { shell: "empty", qb: "gun", backSide: -1 },
  aceTwins: { shell: "doubles", qb: "center", backSide: -1 },
  ucDoubles: { shell: "doubles", qb: "center", backSide: -1 },
  tight13: { shell: "wing", qb: "center", backSide: -1 },
  iPro: { shell: "i", qb: "center", backSide: -1 },
  wing12: { shell: "wing", qb: "center", backSide: -1 },
  gunFlex12: { shell: "flex", qb: "gun", backSide: -1 },
  gunSplit21: { shell: "split", qb: "gun", backSide: 1 },
  gunSpread10: { shell: "doubles", qb: "gun", backSide: -1 },
};

export function createCustomCall(book, from = null, playInfo = null) {
  const personnel = from && PERSONNEL[from.personnel] ? from.personnel : "11";
  const mapped = from && from.shell
    ? { shell: from.shell, qb: from.qb || "gun", backSide: from.backSide ?? -1 }
    : (from && FORM_TO_CUSTOM[from.formation]) || { shell: "doubles", qb: "gun", backSide: -1 };
  const dir = from && (from.dir === 1 || from.dir === -1) ? from.dir : 1;
  let base = {
    book,
    personnel,
    formation: baseFormationFor({ personnel, shell: mapped.shell, qb: mapped.qb }),
    dir,
    motion: "none",
    motionRole: null,
    protection: from && from.protection ? from.protection : "weak",
    play: "custom",
    tag: from && from.tag ? from.tag : "none",
    tempo: from && from.tempo ? from.tempo : "normal",
    custom: {
      id: null,
      name: "",
      shell: mapped.shell,
      qb: mapped.qb,
      condensed: !!(from && from.condensed != null ? from.condensed : playInfo && playInfo.condensed),
      backSide: mapped.backSide,
      mode: "concept",
      concept: "dagger",
      frontPair: "smash",
      backPair: "slantFlat",
      backJob: "checkdown",
      action: "dropback",
      bootSide: 1,
      runType: "insideZone",
      routes: {},
      routeMods: {},
      reads: [],
      hot: null,
    },
  };
  if (playInfo && playInfo.type === "run") {
    base = applyRunTemplate(base, playInfo.runType || "insideZone", from && from.tag === "weak" ? "weak" : "strong");
  } else if (playInfo && playInfo.concept && CONCEPT_BY_ID[playInfo.concept]) {
    base = applyConceptTemplate(base, playInfo.concept);
  } else {
    base = applyConceptTemplate(base, "curlFlat");
  }
  if (from && from.tag && from.tag.includes(":") && base.custom.action !== "run") {
    const [label, routeKey] = from.tag.split(":");
    const formDef = customFormDef(base);
    const man = formDef.skill.find((s) => s.label === label);
    if (man && ROUTES[routeKey] && !routeIllegalReason(base, man.role, routeKey)) {
      base = setCustomRoute(base, man.role, routeKey);
      const reads = [man.role, ...(base.custom.reads || []).filter((r) => r !== man.role)];
      base = { ...base, tag: "none", custom: { ...base.custom, reads } };
    }
  } else if (base.custom.action !== "run") {
    base.tag = "none";
  }
  if (from && from.motion && from.motion !== "none") {
    const formDef = customFormDef(base);
    const men = motionMen(formDef);
    const preferred = [
      from.motionRole ? formDef.skill.find((s) => s.role === from.motionRole) : null,
      from.motion === "shift" ? men.shift : men.motion,
      formDef.skill.find((s) => !motionIllegalReason(formDef, from.motion, s.role)),
    ].find((s) => s && !motionIllegalReason(formDef, from.motion, s.role));
    if (preferred) {
      base.motion = from.motion;
      base.motionRole = preferred.role;
    }
  }
  return base;
}

// ---------------------------------------------------------------- names, engine def, tokens, signature

export function autoCallName(call) {
  const c = call.custom;
  if (c.name && c.name.trim()) return c.name.trim();
  if (c.action === "run") return RUN_TYPES[c.runType]?.name || "Inside Zone";
  if (c.mode === "concept" && c.concept && CONCEPTS[c.concept]) {
    const native = actionFromConcept(c.concept);
    const baseName = CONCEPTS[c.concept].name;
    if (c.action === "boot" && (native !== "boot" || (c.bootSide || 1) !== (CONCEPTS[c.concept].bootSide || 1))) {
      return `Boot ${(c.bootSide || 1) > 0 ? "Strong" : "Weak"} ${baseName}`;
    }
    if (c.action !== native) {
      const prefix = c.action === "pa" ? "PA " : c.action === "rpo" ? "RPO " : c.action === "screen" ? "Screen " : c.action === "quick" ? "Quick " : "";
      return `${prefix}${baseName}`;
    }
    return baseName;
  }
  if (c.mode === "pair") {
    const f = FRONT_CONCEPTS[c.frontPair]?.name || "Smash";
    const b = BACK_CONCEPTS[c.backPair]?.name || "Slant";
    return `${f} / ${b}`;
  }
  const eff = effectiveCustomPlan(call);
  const top = eff.reads.slice(0, 2).map((r) => ROUTES[eff.routes[r]]?.name).filter(Boolean);
  const screenNamed = c.action === "screen" && top.length > 0 && /screen|bubble|shovel/i.test(top[0]);
  const prefix =
    c.action === "pa"
      ? "PA "
      : c.action === "boot"
        ? `Boot ${(c.bootSide || 1) > 0 ? "Strong" : "Weak"} `
        : c.action === "rpo"
          ? "RPO "
          : c.action === "screen" && !screenNamed
            ? "Screen "
            : "";
  return `${prefix}${top.length ? top.join("-") : "Custom Pass"}`;
}

// Shape compatible with HC1's `playOf(call)` AND the engine's `setup.customPlay`.
export function customPlayDef(call) {
  const c = call.custom;
  const formDef = customFormDef(call);
  const name = autoCallName(call);
  const type = c.action === "boot" ? "pa" : c.action;
  const family = c.action === "pa" ? "pa" : c.action === "boot" ? "boot" : c.action;
  const baseConcept = c.mode === "concept" && c.concept && CONCEPTS[c.concept] ? c.concept : c.action === "run" ? "zoneRun" : c.action === "rpo" ? "rpo" : c.action === "screen" ? "rbScreen" : c.action === "boot" ? "paBoot" : c.action === "pa" ? "paCrossers" : c.action === "quick" ? "slantFlat" : "curlFlat";
  const src = c.mode === "concept" && c.concept ? CONCEPTS[c.concept] : null;
  const drop = deriveDropKey(c.action, formDef.qb, c.concept);
  const nativeAct = c.concept ? actionFromConcept(c.concept) : null;
  const bootUnchanged = c.action !== "boot" || (src && (c.bootSide || 1) === (src.bootSide || 1));
  return {
    id: c.id || "custom",
    name,
    type,
    family,
    concept: baseConcept,
    drop,
    routes: { ...c.routes },
    routeMods: { ...(c.routeMods || {}) },
    reads: [...(c.reads || [])],
    hot: c.hot || null,
    runType: c.action === "run" || c.action === "rpo" ? c.runType : undefined,
    bootSide: c.action === "boot" ? c.bootSide || 1 : 0,
    runAction: !!(src && src.runAction),
    olRelease: !!(src && src.olRelease) || (c.action === "screen" && Object.values(c.routes).includes("screen")),
    holdEyes: src ? src.holdEyes || null : null,
    condensed: !!c.condensed,
    custom: true,
    isNamedConcept: !!(src && c.action === nativeAct && bootUnchanged && !Object.keys(c.routeMods || {}).length),
  };
}

// Structural signature used by the defensive coordinator (`defense-ai.js`) to
// recognize repeated custom calls even across minor tweaks.
export function customCallSignature(call) {
  const c = call.custom;
  if (c.action === "run") return `custom:run:${c.runType}:${c.shell}:${c.qb}`;
  const r = ROLE_ORDER.filter((k) => c.routes[k]).map((k) => {
    const m = c.routeMods && c.routeMods[k];
    return `${k}:${c.routes[k]}${m && m.depth ? `@${m.depth}` : ""}${m && m.side ? `s${m.side}` : ""}`;
  }).join(",");
  return `custom:${c.action}:${c.shell}:${c.qb}:${r}`;
}

// Spoken tokens (`{ kind, text }`) guaranteed 100% present in both coach (`c.*`)
// and QB relay (`r.*`) voice sprites in `qb/audio/manifest.json`.
export function customCallTokens(call) {
  const c = call.custom;
  const formDef = customFormDef(call);
  const side = call.dir > 0 ? "Right" : "Left";
  const tokens = [{ kind: "personnel", text: call.personnel }];
  const qbWord = c.qb === "gun" ? "Gun" : c.qb === "pistol" ? "Pistol" : "Under Center";
  const shellWord = c.shell === "doubles" && call.personnel === "12" ? "Ace" : c.shell === "doubles" && call.personnel === "10" ? "Spread" : SPOKEN_SHELL[c.shell] || "Doubles";
  const formParts = [qbWord, shellWord, side];
  if (c.condensed) formParts.push("Close");
  tokens.push({ kind: "formation", text: formParts.join(" ") });
  if (c.qb === "gun" && c.shell !== "empty") {
    tokens.push({ kind: "formation", text: (c.backSide ?? -1) > 0 ? "Back Strong" : "Back Weak" });
  }
  if (call.motion && call.motion !== "none" && MOTION_WORD[call.motion]) {
    const mover = (call.motionRole && formDef.skill.find((s) => s.role === call.motionRole)) || formDef.skill.find((s) => !motionIllegalReason(formDef, call.motion, s.role));
    if (mover) tokens.push({ kind: "motion", text: `${mover.label} ${MOTION_WORD[call.motion]}` });
  }
  if (c.action === "run") {
    const runSideDir = call.tag === "weak" ? -call.dir : call.dir;
    tokens.push({ kind: "concept", text: `${RUN_TYPES[c.runType].name} ${runSideDir > 0 ? "Right" : "Left"}` });
    return tokens;
  }
  const eff = effectiveCustomPlan(call);
  if (c.action !== "rpo" && c.action !== "screen") {
    const prot = protectionFor(eff.routes);
    const num = Math.min(7, Math.max(5, prot.count)) * 10;
    const slide = call.protection === "strong" ? call.dir : -call.dir;
    const slideWord = slide > 0 ? "Ram" : "Lion";
    const kind = call.protection === "max" ? " Max" : call.protection === "scat" ? " Scat" : "";
    tokens.push({ kind: "protection", text: `${num}${kind} ${slideWord}` });
  }
  const bootWord = `Boot ${(c.bootSide || 1) > 0 ? "Strong" : "Weak"}`;
  if (c.mode === "concept" && c.concept && CONCEPTS[c.concept]) {
    const native = actionFromConcept(c.concept);
    if (c.action === "boot" && (native !== "boot" || (c.bootSide || 1) !== (CONCEPTS[c.concept].bootSide || 1))) {
      tokens.push({ kind: "concept", text: bootWord });
    } else if (c.action !== native) {
      const actTok = c.action === "pa" ? "Play Action" : c.action === "rpo" ? `${RUN_TYPES[c.runType].name} RPO` : c.action === "screen" ? "Screen" : c.action === "quick" ? "Quick" : null;
      if (actTok) tokens.push({ kind: "concept", text: actTok });
    }
    tokens.push({ kind: "concept", text: CONCEPTS[c.concept].name });
    for (const r of eff.reads) {
      const mod = c.routeMods && c.routeMods[r];
      if (!mod || !Number.isFinite(mod.depth)) continue;
      const sk = formDef.skill.find((s) => s.role === r);
      const rk = eff.routes[r];
      if (!sk || !rk || NOT_A_ROUTE.has(rk)) continue;
      tokens.push({ kind: "tag", text: `${sk.label} ${SPOKEN_ROUTE[rk] || "Go"} ${Math.round(mod.depth)}` });
    }
  } else if (c.action === "rpo") {
    tokens.push({ kind: "concept", text: `${RUN_TYPES[c.runType].name} RPO` });
    const r0 = eff.reads[0];
    const sk0 = r0 ? formDef.skill.find((s) => s.role === r0) : null;
    if (sk0 && eff.routes[r0]) tokens.push({ kind: "tag", text: `${sk0.label} ${SPOKEN_ROUTE[eff.routes[r0]] || "Slant"}` });
  } else {
    const actWord = c.action === "pa" ? "Play Action" : c.action === "boot" ? bootWord : c.action === "screen" ? "Screen" : c.action === "quick" ? "Quick" : null;
    if (actWord) tokens.push({ kind: "concept", text: actWord });
    const shown = eff.reads.slice(0, 3);
    for (const r of shown) {
      const sk = formDef.skill.find((s) => s.role === r);
      const rk = eff.routes[r];
      if (!sk || !rk || NOT_A_ROUTE.has(rk)) continue;
      const word = SPOKEN_ROUTE[rk] || "Go";
      const d = c.routeMods && c.routeMods[r] && Number.isFinite(c.routeMods[r].depth) ? Math.round(c.routeMods[r].depth) : null;
      tokens.push({ kind: actWord ? "tag" : "concept", text: `${sk.label} ${word}${d !== null ? ` ${d}` : ""}` });
    }
  }
  return tokens;
}

// ---------------------------------------------------------------- saved personal calls

let saveSeq = 1;

export function serializeSavedCall(call, label = "") {
  const cleanName = (label || autoCallName(call)).trim().slice(0, 32);
  return {
    id: call.custom.id || `sv_${Date.now().toString(36)}_${saveSeq++}`,
    name: cleanName,
    personnel: call.personnel,
    dir: call.dir,
    motion: call.motion || "none",
    motionRole: call.motionRole || null,
    protection: call.protection || "weak",
    tag: call.tag || "none",
    custom: { ...call.custom, name: cleanName, routes: { ...call.custom.routes }, routeMods: { ...(call.custom.routeMods || {}) }, reads: [...(call.custom.reads || [])] },
  };
}

export function hydrateSavedCall(entry, book, tempo = "normal") {
  if (!entry || !entry.custom || !PERSONNEL[entry.personnel]) return null;
  const call = {
    book,
    personnel: entry.personnel,
    formation: baseFormationFor({ personnel: entry.personnel, shell: entry.custom.shell, qb: entry.custom.qb }),
    dir: entry.dir === -1 ? -1 : 1,
    motion: entry.motion || "none",
    motionRole: entry.motionRole || null,
    protection: entry.protection || "weak",
    play: "custom",
    tag: entry.tag || "none",
    tempo,
    custom: {
      ...entry.custom,
      id: entry.id,
      name: entry.name || "",
      routes: { ...(entry.custom.routes || {}) },
      routeMods: { ...(entry.custom.routeMods || {}) },
      reads: [...(entry.custom.reads || [])],
    },
  };
  return validateCustomCall(call).ok ? call : null;
}

export { ROUTE_DEPTH, ROUTE_BREAK_PAIR, routeDepthReason, routeBreakReason };
