// What the dock, the Adjust drawer and the audible menu say, and where they
// and the play card sit. No DOM here, so tests run it under Node.
import { mikeCandidates } from "../../../js/sim/engine.js";
import { killWord, codeFor } from "../../../js/sim/audible-codes.js";
import { CONCEPTS, DROPS, FORMATIONS, conceptRoutes, calledRoutes, dropFor, fitPlayName } from "../../../js/sim/offense.js";
import { wantsTwo, wantsOnside } from "../../../js/ui/situations-ui.js";
import { protectionCalls } from "../line.js";
import { playDiagram, CARD_FRAME } from "../play-card.js";

// Seconds of play clock each call at the line takes (engine.js).
export const COST = Object.freeze({ audible: 2, kill: 1.2, hardCount: 1.5, dummy: 1 });
export const costText = (sec) => `−${sec}s`;

const numOf = (d) => String(d.num || d.label || d.role || "");
const keepsIn = (p) => p.pos === "RB" || p.pos === "TE" || p.pos === "FB";

// The protection in force, in a few characters for the Adjust button.
export function protectionSummary(s) {
  const c = protectionCalls(s);
  const left = c.slide < 0;
  const max = !!s.maxProtect;
  const way = left ? "Slide left" : "Slide right";
  const parts = [c.mike ? `Mike ${c.mike}` : "", way, max ? "Max" : ""].filter(Boolean);
  // A phone has room for two of the three.
  const brief = max ? [c.mike ? `Mike ${c.mike}` : way, "Max"].join(" · ") : parts.join(" · ");
  return {
    mike: c.mike,
    left,
    word: c.word,
    max,
    mine: c.by === "you" || max,
    text: parts.join(" · "),
    brief,
    spoken: [c.mike ? `Mike ${c.mike}` : "", `slide ${left ? "left" : "right"}`, max ? "max protect" : "base protection"].filter(Boolean).join(", "),
  };
}

// Everything the Adjust drawer shows.
export function drawerModel(s) {
  const c = protectionCalls(s);
  const sum = protectionSummary(s);
  const cands = mikeCandidates(s).slice();
  const cur = s.byId[s.mikeId];
  if (cur && !cands.includes(cur)) {
    cands.push(cur);
    cands.sort((a, b) => a.x - b.x);
  }
  const extra = s.offense.filter(keepsIn);
  const backBlocks = s.offense.some((p) => (p.pos === "RB" || p.pos === "FB") && (p.routeKey === "block" || p.routeKey === "checkdown"));
  const way = sum.left ? "left" : "right";
  const other = sum.left ? "right" : "left";
  const word = killWord(s.book && s.book.id);
  const audibles = (s.audibles || []).filter((k) => CONCEPTS[k]).length;
  const late = s.playClock < 3;

  const audible = {
    id: "audible",
    title: "Audible",
    key: "A",
    cost: costText(COST.audible),
    note: s.audibled ? "Used on this play" : !audibles ? "None for this play" : late ? "Late: risky call" : "Pick another play",
    off: !!s.audibled || !audibles,
    warn: !s.audibled && !!audibles && late,
  };
  const killOff = !!s.killed || !!s.headsetCut || !s.killConcept;
  const kill = {
    id: "kill",
    title: "Kill",
    word: word === "Kill" ? "" : word,
    key: "K",
    cost: costText(COST.kill),
    note: s.killed ? "Backup play is on" : s.headsetCut ? "Lost when radio cut" : !s.killConcept ? "No backup play" : late ? "Late: risky call" : "Go to backup play",
    off: killOff,
    warn: !killOff && late,
  };
  const hard = {
    id: "hardCount",
    title: "Hard count",
    key: "H",
    cost: costText(COST.hardCount),
    note: s.silent ? "Silent on the road" : s.hardCounts ? "Used: no effect now" : "Draw them offside",
    off: !!s.silent,
    spent: !s.silent && s.hardCounts > 0,
  };
  const dummy = {
    id: "dummy",
    title: "Dummy call",
    key: "D",
    cost: costText(COST.dummy),
    note: s.dummies ? "Used: weaker now" : "Bait with fake call",
    off: false,
    spent: s.dummies > 0,
  };

  return {
    by: c.by === "you" ? "Your call" : "Center's call",
    mine: c.by === "you",
    mike: {
      num: c.mike,
      key: "M",
      note: cands.length ? "Extra man your line blocks" : "No one to point out",
      brief: cands.length ? "Extra man to block" : "No one to point out",
      men: cands.map((d) => ({ id: d.id, num: numOf(d), on: d.id === s.mikeId })),
    },
    slide: {
      left: sum.left,
      note: backBlocks ? `Line goes ${way}, back picks up ${other}` : `Line goes ${way}`,
      brief: backBlocks ? `Line ${way}, back ${other}` : `Line goes ${way}`,
      options: [
        { id: "left", value: -1, title: "Lion", sub: "Left", key: "Q", on: sum.left, name: "Slide Lion, left" },
        { id: "right", value: 1, title: "Ram", sub: "Right", key: "E", on: !sum.left, name: "Slide Ram, right" },
      ],
    },
    protect: {
      max: sum.max,
      key: "P",
      off: !extra.length,
      note: !extra.length ? "No backs or tight ends" : sum.max ? "Backs and tight ends block" : "As the play was called",
      brief: !extra.length ? "No extra blockers" : sum.max ? "All stay in" : "As called",
      options: [
        { id: "base", value: false, title: "Base", sub: "Standard", on: !sum.max, name: "Base protect" },
        { id: "max", value: true, title: "Max", sub: "Extra blockers", on: sum.max, name: "Max protect" },
      ],
    },
    calls: [audible, kill],
    cadence: [hard, dummy],
  };
}

const FAMILY = { quick: "Quick game", dropback: "Dropback", shot: "Deep shot", playaction: "Play action", screen: "Screen", rpo: "RPO", run: "Run" };

export const conceptName = (s, k) => fitPlayName((s && s.book && s.book.conceptNames && s.book.conceptNames[k]) || CONCEPTS[k].name, { formation: s && s.formation });

// The offense as it would line up after checking to `concept`: a copy, so
// the snap itself is never touched. Mirrors the engine's dealNewPlay.
export function previewState(s, concept) {
  const c = CONCEPTS[concept];
  const su = s.setup || {};
  const form = s.formDef || FORMATIONS[s.formation];
  if (!c || !form) return null;
  const ref = su.alignment ? form : s.formation;
  const called = concept === su.concept && (su.protection || su.tag) ? calledRoutes(concept, ref, { protection: su.protection, tag: su.tag }) : null;
  const routes = called ? called.routes : conceptRoutes(concept, ref);
  const dropKey = dropFor(concept, ref);
  const offense = s.offense.map((p) => ({ ...p }));
  const byRole = {};
  for (const p of offense) if (p.role && p.role !== "ol" && p.role !== "qb") byRole[p.role] = p;
  let reads = [];
  const first = called ? called.first : null;
  for (const role of first ? [first, ...c.reads.filter((r) => r !== first)] : c.reads) {
    const p = byRole[role];
    if (p && routes[role] !== "block" && routes[role] !== "mesh") reads.push({ id: p.id, n: reads.length + 1, role });
  }
  const outlet = called ? called.outlet : null;
  if (outlet && byRole[outlet] && !reads.some((r) => r.role === outlet)) reads.push({ id: byRole[outlet].id, n: reads.length + 1, role: outlet });
  const kept = new Set();
  for (const p of Object.values(byRole)) {
    p.routeKey = routes[p.role] || "checkdown";
    p.routeMod = null;
    const r = reads.find((x) => x.id === p.id);
    p.readNum = r ? r.n : null;
  }
  for (const p of offense) {
    if ((s.maxProtect && keepsIn(p)) || (s.keptIn || {})[p.id]) {
      p.routeKey = "block";
      p.readNum = null;
      kept.add(p.id);
    }
  }
  reads = reads.filter((r) => !kept.has(r.id));
  const byId = {};
  for (const p of offense) byId[p.id] = p;
  return {
    concept,
    formation: s.formation,
    formDef: s.formDef,
    dropKey,
    drop: DROPS[dropKey],
    dir: s.dir,
    los: s.los,
    ballX: s.ballX,
    book: s.book,
    setup: su,
    offense,
    byId,
    qb: byId[s.qb.id] || s.qb,
    reads,
    call: [],
    killed: false,
    audibled: concept,
    maxProtect: !!s.maxProtect,
    motion: s.motion,
    motionMan: s.motionMan,
    motionType: s.motionType,
  };
}

// The audible menu's rows. `name` is how the game names a concept.
export function audibleModel(s, name = conceptName) {
  const book = s.book && s.book.id;
  const rows = [];
  (s.audibles || []).forEach((k, i) => {
    const c = CONCEPTS[k];
    if (!c) return;
    const code = codeFor(book, k) || "";
    const title = name(s, k);
    const kind = FAMILY[c.family] || "";
    rows.push({ i, n: i + 1, concept: k, code, name: title, kind: title.toLowerCase().includes(kind.toLowerCase()) ? "" : kind });
  });
  const late = s.playClock < 3;
  return { rows, cost: costText(COST.audible), costNote: late ? "Late: a receiver may miss it" : "play clock", late };
}

export function audiblePreview(s, concept) {
  const p = previewState(s, concept);
  return p ? playDiagram(p, null) : null;
}

// ---------------------------------------------------------------- situation tools

// What letting the clock run costs.
export function runoffWords(r) {
  if (!r) return { text: "", tone: "" };
  if (r.hitsTwoMin) return { text: "To 2:00 warning", tone: "info", long: "Stops at the two-minute warning" };
  if (r.expires) return { text: "Clock runs out", tone: "bad", long: "The clock runs out first" };
  if (r.hitsQuarter) return { text: "Ends quarter", tone: "warn", long: "The quarter ends first" };
  const sec = Math.max(1, Math.round(r.seconds || 0));
  return { text: costText(sec), tone: "", long: `Uses ${sec} ${sec === 1 ? "second" : "seconds"}` };
}

const afterTry = (s, pts) => {
  const m = s.us + pts - s.them;
  return m === 0 ? "Ties it" : m > 0 ? `Up ${m}` : `Down ${-m}`;
};

// The same choices as QB1's situationClockTools, in First Person's words.
// `run` names the controller call; `group` is "main" for the choices that
// move the game on and "tool" for the clock tools.
export function situationTools(info, { phase, tempoKey = "T" } = {}) {
  if (!info) return [];
  const main = (id, label, key, o = {}) => ({ id, label, key, group: "main", sub: "", tone: "", primary: false, ...o });
  const tool = (id, label, key, o = {}) => ({ id, label, key, group: "tool", sub: "", tone: "", primary: false, ...o });
  if (info.recap) return [main("next", "Take the field", "Space", { primary: true })];
  const s = info.series;
  if (info.pendingTry) {
    const two = wantsTwo(s);
    const known = s && Number.isFinite(s.us) && Number.isFinite(s.them);
    return [
      main("pat", "Kick extra point", "1", { sub: known ? afterTry(s, 1) : "1 point", primary: !two }),
      main("two", "Go for 2", "2", { sub: known ? afterTry(s, 2) : "Live snap", primary: two }),
    ];
  }
  if (s && s.over) {
    if (info.canOnside) {
      const onside = wantsOnside(s);
      return [main("onside", "Onside kick", "O", { sub: "7.5% chance", primary: onside }), main("kickoff", "Kickoff", "Space", { sub: "Deep kick", primary: !onside })];
    }
    return [main("kickoff", "Continue", "Space", { primary: true })];
  }
  if (info.pendingTwoPt) return [];
  if (phase !== "presnap" && phase !== "dead") return [];

  const out = [];
  const stops = (r) => !!(r && (r.hitsTwoMin || r.expires || r.hitsQuarter));
  if (info.timeout) {
    const urgent = phase === "dead" && !!(info.nextRunoff && info.nextRunoff.expires);
    out.push(tool("timeout", "Timeout", "O", { sub: `${s.timeouts} left`, pips: Math.max(0, Math.min(3, s.timeouts | 0)), primary: urgent, title: `Call timeout (${s.timeouts} left)` }));
  }
  if (info.spike) {
    const r = runoffWords(info.spikeRunoff);
    out.push(tool("spike", "Spike", "X", { sub: r.text || "Stop clock", tone: r.tone, title: `Spike the ball to stop the clock${r.long ? `. ${r.long}` : ""}` }));
  }
  if (info.kneelOffered) {
    out.push(tool("kneel", "Kneel", "N", info.canKneelOut ? { sub: "Wins it", tone: "good", title: "Kneel to run out the clock and win" } : { sub: "Burn clock", title: "Take a knee to run clock" }));
  }
  const kr = info.kickRunoff;
  const k = runoffWords(kr);
  if (info.fg && info.fgInfo) {
    const pct = Math.round(info.fgInfo.p * 100);
    const sub = stops(kr) ? k.text : `${pct}%${kr ? ` · ${k.text}` : ""}`;
    out.push(tool("fg", `${info.fgInfo.dist}-yd FG`, "G", { sub, tone: k.tone, title: `${info.fgInfo.dist}-yard field goal, ${pct}% to make${k.long ? `. ${k.long}` : ""}` }));
  }
  if (info.punt) out.push(tool("punt", "Punt", "U", { sub: k.text || "Kick away", tone: k.tone, title: `Send out the punt team${k.long ? `. ${k.long}` : ""}` }));
  out.push(tool("tempo", "Tempo", tempoKey, { sub: info.tempo ? "Hurry-up" : "Huddle", on: !!info.tempo, title: info.tempo ? "Hurry-up, no huddle. Switch to huddling" : "Huddling between plays. Switch to hurry-up" }));
  return out;
}

// ---------------------------------------------------------------- dock

const LIVE_ICONS = { Scramble: "run", "Throw away": "arc", Run: "run", Give: "swap", Keep: "run", Slide: "down", "Set feet": "target" };

// How a button main.js asked for is drawn in the dock.
// Null for one that has nothing to add: Scramble while its choice is open.
export function dockItem({ label, keys = [], cls = "", disabled = false, role = "", live = false, choosing = false, runoff = null }) {
  if (live && choosing && label === "Scramble") return null;
  const has = (c) => cls.split(/\s+/).includes(c);
  const it = { id: role || label, label, sub: "", keys, primary: has("primary"), on: has("on"), disabled, tone: "", icon: "", group: "main", role };
  if (role === "card") return { ...it, label: "Play card", short: "Card", icon: "card" };
  if (role === "adjust") return { ...it, label: "Adjust", icon: "sliders" };
  if (role === "cam") return { ...it, icon: label === "Helmet" ? "helmet" : "camera" };
  if (live) return { ...it, icon: LIVE_ICONS[label] || "", lead: label === "Give", big: label === "Give" || label === "Keep" || label === "Slide" };
  if (label.startsWith("Next Snap")) {
    const r = runoffWords(runoff);
    return { ...it, id: "go", label: "Next snap", sub: r.text, tone: r.tone, title: r.long || "" };
  }
  if (it.primary || has("go")) it.id = "go";
  if (label === "Reading… held") return { ...it, label: "Reading…", sub: "Snap queued", wait: true };
  if (label === "Reading…") return { ...it, wait: true };
  if (label === "Snap armed") return { ...it, label: "Snap armed", sub: "After motion", wait: true };
  if (label === "Stop tape") return { ...it, icon: "stop" };
  if (label === "Skip the run") return { ...it, icon: "skip" };
  if (label === "Teach tape") return { ...it, icon: "film" };
  return it;
}

// ---------------------------------------------------------------- placement

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

// Which dock this is. Skipping the run, watching the ball and the moment
// after the whistle keep to the corners the pocket moves were in.
export function dockMode(app, ctx = {}, items = []) {
  const s = app.state;
  if (ctx.live) return "live";
  if (ctx.hold) return "hold";
  if (app.runFilm) return "film";
  if (!s) return "";
  if (s.phase === "presnap") return app.huddle ? "huddle" : "line";
  if (s.phase === "air" || s.phase === "yac") return "film";
  return items.length && items.every((it) => it.role === "cam") ? "film" : s.phase;
}

// The shape of the screen, which decides how the dock and panels are built.
export function screenShape(w, h) {
  if (h < 500 && w > h) return "short";
  if (w < 640) return "narrow";
  return "wide";
}

// Widths the panels are built for, and the size of an audible's preview.
export const PANEL = {
  drawer: { wide: 680, short: 820, narrow: 420 },
  audibles: { wide: 660, short: 600, narrow: 420 },
};
export const PREVIEW = { wide: { w: 276, h: 154 }, short: { w: 80, h: 40 }, narrow: { w: 80, h: 40 } };

// Where the play card and an open panel go, in HUD pixels.
//   w, h    the stage
//   inset   { left, right, bottom } margins
//   top     the lowest edge of the score bug and clock
//   dock    { left, top, right, bottom } or null
//   card    null, or { expanded, facts }
//   panel   null, or { kind: "drawer" | "audibles", h }
// Returns { shape, card, panel, yields }. `bottom` is measured up from the
// stage's bottom edge; `yields` says the card stepped aside for the panel.
export function arrange({ w, h, inset = {}, top = 48, dock = null, card = null, panel = null, touch = false, align = "center" }) {
  const shape = screenShape(w, h);
  const L = inset.left ?? 12;
  const R = inset.right ?? 12;
  const B = inset.bottom ?? 12;
  const gap = shape === "wide" ? 12 : 8;
  const ceil = top + gap;
  const full = w - L - R;
  const floor = h - B;
  const overDock = dock ? dock.top - gap : floor;
  const head = (touch ? CARD_FRAME.headTouch : CARD_FRAME.head) + CARD_FRAME.border;
  const facts = !card || card.facts !== false;

  // The lowest a box from the left margin, `bw` wide, may reach.
  const floorFor = (bw) => (shape === "narrow" || (dock && L + bw > dock.left - gap) ? overDock : floor);

  const box = (cw, dh, y, expanded, side) => {
    const extraW = CARD_FRAME.border + (side && facts ? CARD_FRAME.factsSide : 0);
    const extraH = head + (expanded && !side && facts ? CARD_FRAME.facts : 0);
    dh = Math.round(dh);
    return { left: L, bottom: Math.round(h - y), w: Math.round(cw), h: dh + extraH, dw: Math.round(cw) - extraW, dh, side, expanded };
  };

  const compact = (limit = full) => {
    const cw = Math.min(limit, shape === "short" ? 240 : shape === "narrow" ? 288 : clamp(Math.round(w * 0.21), 280, 300));
    const y = floorFor(cw);
    const dh = Math.min(Math.round((cw - 2) * (shape === "narrow" ? 0.52 : 0.56)), y - ceil - head);
    return box(cw, Math.max(100, dh), y, false, false);
  };

  const large = (limit = full) => {
    const side = shape === "short";
    const extraW = CARD_FRAME.border + (side && facts ? CARD_FRAME.factsSide : 0);
    const extraH = head + (!side && facts ? CARD_FRAME.facts : 0);
    const ratio = side ? 0.56 : shape === "narrow" ? 0.58 : 0.56;
    // On a short laptop window the large card leaves the middle of the field open.
    const most = Math.min(limit, side ? 440 : shape === "wide" ? clamp(Math.round(h * 0.58), 420, 490) : 580);
    const fit = (y) => {
      // A tall phone keeps a strip for the radio above the card.
      const room = y - ceil - extraH - (shape === "narrow" ? 120 : 0);
      const dh = Math.max(100, Math.min(room, (most - extraW) * ratio));
      const cw = Math.min(most, Math.max(300, Math.ceil(dh / ratio + extraW)));
      return box(cw, dh, y, true, side);
    };
    const low = fit(floor);
    return floorFor(low.w) === floor ? low : fit(overDock);
  };

  const pick = (limit) => {
    if (!card.expanded) return compact(limit);
    const big = large(limit);
    return limit < full && big.dw < 340 ? compact(limit) : big;
  };

  if (!panel) return { shape, card: card ? pick(full) : null, panel: null, yields: false };

  const pw = Math.min(full, PANEL[panel.kind][shape]);
  const room = Math.floor(overDock - ceil);
  // Keep a strip above the panel for the radio where there is one to keep.
  const radio = shape === "short" ? 0 : 96;
  const ph = panel.h || 340;
  const maxH = room - radio >= ph ? room - radio : room;
  const place = (lo) => {
    const want = !dock ? (w - pw) / 2 : align === "right" ? dock.right - pw : (dock.left + dock.right - pw) / 2;
    return { left: Math.round(clamp(want, lo, Math.max(lo, w - R - pw))), bottom: Math.round(h - overDock), w: pw, maxH };
  };

  if (!card) return { shape, card: null, panel: place(L), yields: false };
  const beside = full - pw - gap;
  if (shape !== "narrow" && beside >= 236) {
    const c = pick(beside);
    return { shape, card: c, panel: place(L + c.w + gap), yields: false };
  }
  return { shape, card: null, panel: place(L), yields: true };
}
