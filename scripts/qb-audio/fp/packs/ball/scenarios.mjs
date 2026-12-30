// Bench scenarios for the ball pack: every take of each ball sound, the kicks
// by kind and a run of bounces. `node scripts/qb-audio/fp/bench.mjs --scenarios <this file>`
export const scenarios = [];
const add = (name, len, steps, win, extra = {}) => scenarios.push({ name, len, steps, win, solo: "effects", fpOnly: true, ...extra });

// Plays take i of `group`, or of `or` where the bank has no such group.
const take = (group, i, or = group, more = "") =>
  `{ const f = sound.stage.field, b = sound.stage.bank; const g = b.knows("${group}") ? "${group}" : "${or}"; const all = b.takes(g); f.play(g, { clip: all[${i} % all.length]${more} }); }`;

const GROUPS = [["kick", "kick"], ["punt", "kick"], ["bounce", "bounce"], ["bounceSoft", "bounce"]];
const GAP = 1;
for (const [g, or] of GROUPS) {
  const n = 5;
  add(`takes-${g}`, n * GAP + 1, Array.from({ length: n }, (_, i) => [0.5 + i * GAP, take(g, i, or)]), [0.4, n * GAP], {
    parts: Array.from({ length: n }, (_, i) => [`t${i + 1}`, 0.4 + i * GAP, GAP]),
  });
}
const KINDS = ["fg", "punt", "pat", "kickoff", "onside"];
add("kicks-by-kind", KINDS.length * 1.2 + 1, KINDS.map((k, i) => [0.5 + i * 1.2, `a.kick("${k}");` + (k === "onside" ? ' a.sfx("bounce", { delay: 0.25 });' : "")]), [0.4, KINDS.length * 1.2], {
  parts: KINDS.map((k, i) => [k, 0.4 + i * 1.2, 1.1]),
});
// Three loose balls, each landing and settling.
const runs = [0, 1, 2].map((i) => {
  const t = 0.5 + i * 1.6;
  return [[t, take("bounce", i)], [t + 0.4, take("bounceSoft", i, "bounce", ", gain: 0.45")], [t + 0.62, take("bounceSoft", i + 1, "bounce", ", gain: 0.25")]];
});
add("bounce-runs", 5.5, runs.flat(), [0.4, 5]);
add("kick-stack", 9, [[0, 'a.setSituation({down:3,togo:8,offenseHome:false,phase:"live",noise:0.8,redZone:false,lateClose:false,playClock:null});'], [4, 'a.kick("fg"); a.sfx("catch"); a.sfx("snap"); a.sfx("bounce"); a.react("bigPlay");']], [4, 3], { solo: undefined });
