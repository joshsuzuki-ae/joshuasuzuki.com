import { FORMATIONS } from "../../qb/js/sim/offense.js";
import { clamp } from "../../qb/js/sim/geom.js";

// The depth chart: archetypes, not people. `speed` scales the engine's
// position speed, `hands` shifts catching, `block` scales how long he holds
// a rusher and what he's worth as a run blocker, `run` is the back's vision.
export const ROSTER = [
  { id: "wr1", group: "WR", tag: "WR1", name: "Route runner", num: 11, speed: 1.0, hands: 0.06, block: 1 },
  { id: "wr2", group: "WR", tag: "WR2", name: "Burner", num: 13, speed: 1.045, hands: -0.03, block: 0.9 },
  { id: "wr3", group: "WR", tag: "WR3", name: "Slot", num: 17, speed: 0.995, hands: 0.04, block: 0.9, quick: 1.07 },
  { id: "wr4", group: "WR", tag: "WR4", name: "Big target", num: 19, speed: 0.965, hands: 0.05, block: 1.15 },
  { id: "wr5", group: "WR", tag: "WR5", name: "Rookie", num: 84, speed: 1.02, hands: -0.07, block: 0.85 },
  { id: "te1", group: "TE", tag: "TE1", name: "Complete tight end", num: 87, speed: 1.0, hands: 0.03, block: 1.05 },
  { id: "te2", group: "TE", tag: "TE2", name: "Move tight end", num: 85, speed: 1.05, hands: 0.05, block: 0.8 },
  { id: "te3", group: "TE", tag: "TE3", name: "Blocking tight end", num: 89, speed: 0.93, hands: -0.1, block: 1.3 },
  { id: "rb1", group: "RB", tag: "RB1", name: "Feature back", num: 28, speed: 1.0, hands: 0, block: 1, run: 1.07 },
  { id: "rb2", group: "RB", tag: "RB2", name: "Third-down back", num: 25, speed: 1.0, hands: 0.1, block: 1.2, run: 0.95 },
  { id: "rb3", group: "RB", tag: "RB3", name: "Power back", num: 34, speed: 0.96, hands: -0.1, block: 0.95, run: 1.02, power: true },
  { id: "fb1", group: "FB", tag: "FB", name: "Fullback", num: 44, speed: 1.0, hands: 0, block: 1.2 },
];

const BY_ID = Object.fromEntries(ROSTER.map((p) => [p.id, p]));
// Who starts where: slot label, then the order players are tried in.
const DEPTH = {
  WR: { X: ["wr1", "wr4", "wr2", "wr5", "wr3"], Z: ["wr2", "wr5", "wr4", "wr1", "wr3"], H: ["wr3", "wr5", "wr4", "wr1", "wr2"], W: ["wr4", "wr5", "wr3", "wr1", "wr2"] },
  TE: { Y: ["te1", "te3", "te2"], F: ["te2", "te1", "te3"], H: ["te3", "te2", "te1"] },
  RB: { RB: ["rb1", "rb2", "rb3"] },
  FB: { F: ["fb1", "te3"] },
};
const TIRED = 55;
const FRESH = 70;

export function createTeam() {
  return { energy: Object.fromEntries(ROSTER.map((p) => [p.id, 100])), pins: {} };
}

// Slots a formation fields, in the order they are listed on the sheet.
export function slotsOf(formation) {
  return FORMATIONS[formation].skill.map((s) => ({ label: s.label, group: s.pos === "FB" ? "FB" : s.pos, role: s.role }));
}

export function candidatesFor(slot) {
  const order = (DEPTH[slot.group] || {})[slot.label] || Object.values(DEPTH[slot.group] || {})[0] || [];
  return order.map((id) => BY_ID[id]);
}

// Who plays each slot: a pinned choice if the coach made one, else the
// starter, else the next man when the starter is gassed.
export function lineupFor(team, formation) {
  const used = new Set();
  const lineup = {};
  const slots = slotsOf(formation);
  for (const slot of slots) {
    const pin = team.pins[`${slot.group}:${slot.label}`];
    if (pin && BY_ID[pin] && !used.has(pin)) {
      lineup[slot.label] = BY_ID[pin];
      used.add(pin);
    }
  }
  for (const slot of slots) {
    if (lineup[slot.label]) continue;
    const cands = candidatesFor(slot).filter((p) => !used.has(p.id));
    const starter = cands[0];
    let pick = starter;
    if (starter && team.energy[starter.id] < TIRED) pick = cands.find((p) => team.energy[p.id] >= FRESH) || starter;
    if (pick) {
      lineup[slot.label] = pick;
      used.add(pick.id);
    }
  }
  return lineup;
}

// Cycle the man in a slot through the depth chart (a pin); the starter clears it.
export function cycleSlot(team, formation, label, step = 1) {
  const slot = slotsOf(formation).find((s) => s.label === label);
  if (!slot) return;
  const lineup = lineupFor(team, formation);
  const taken = new Set(Object.entries(lineup).filter(([l]) => l !== label).map(([, p]) => p.id));
  const cands = candidatesFor(slot).filter((p) => !taken.has(p.id));
  if (cands.length < 2) return;
  const at = cands.findIndex((p) => p.id === lineup[label].id);
  const next = cands[(at + step + cands.length) % cands.length];
  const key = `${slot.group}:${slot.label}`;
  if (next === cands[0]) delete team.pins[key];
  else team.pins[key] = next.id;
}

// QB1's receivers drop about one open ball in ten, which a player throwing
// every pass can live with. Over a whole game of someone else's throws it
// reads as a team that can't catch: these bring drops down to about one in
// twenty.
const SURE_HANDS = { WR: 0.03, TE: 0.04, RB: 0.03, FB: 0.06 };

// The lineup as the engine takes it (setup.lineup): each man's traits and
// how fresh he is, by formation letter.
export function lineupTraits(team, lineup, formation) {
  const out = {};
  for (const slot of FORMATIONS[formation].skill) {
    const pl = lineup[slot.label];
    if (!pl) continue;
    out[slot.label] = { speed: pl.speed, quick: pl.quick || 1, hands: (SURE_HANDS[slot.pos] || 0) + pl.hands, block: pl.block, run: pl.run || 1, power: !!pl.power, energy: team.energy[pl.id], num: pl.num };
  }
  return out;
}

// HC1's own notes on the engine's players: who he is, for the run model and the card.
export function noteLineup(state, team, lineup) {
  for (const p of state.offense) {
    const pl = lineup[p.label];
    if (!pl || p.pos === "OL" || p.pos === "QB") continue;
    p.hc = { id: pl.id, tag: pl.tag, name: pl.name, block: pl.block, run: pl.run || 1, power: !!pl.power, energy: team.energy[pl.id] };
  }
}

const DEEP = new Set(["go", "fade", "seam", "bendSeam", "post", "corner", "wheel", "deepCross", "sail"]);

// After a snap: the men on the field tire (more for deep routes and
// carries, more in the hurry-up), the bench recovers.
export function spendEnergy(team, lineup, { routes = {}, carrier = null, hurry = false } = {}) {
  const on = new Set();
  for (const [label, pl] of Object.entries(lineup)) {
    on.add(pl.id);
    let cost = 5;
    if (DEEP.has(routes[label])) cost += 4;
    if (carrier === label) cost += pl.group === "RB" ? 7 : 4;
    if (hurry) cost *= 1.5;
    team.energy[pl.id] = clamp(team.energy[pl.id] - cost, 5, 100);
  }
  for (const p of ROSTER) if (!on.has(p.id)) team.energy[p.id] = clamp(team.energy[p.id] + 14, 5, 100);
}

export function restAll(team, amount = 45) {
  for (const p of ROSTER) team.energy[p.id] = clamp(team.energy[p.id] + amount, 5, 100);
}
