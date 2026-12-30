// Mid-Daily progress persistence for first person: reload mid-game and pick up
// on the snap you were on, with dots, stats and end-of-day ceiling intact.
import { keptMoment } from "../../js/ui/daily-moment.js";
import { passerRating } from "../../js/sim/grading.js";
import { DAILY_DRAW } from "../../js/sim/game.js";

// How many days' unfinished Dailies are kept, so a day opened by its date
// leaves today's alone.
export const RESUME_DAYS = 5;

// What a flag on a screen left on the result (sim/screen-rules.js).
function keptFlag(r) {
  if (r.declined === true) return { declined: true };
  if (r.kind !== "penalty") return {};
  const was = r.calledBack;
  return {
    ...(typeof r.why === "string" ? { why: r.why.slice(0, 60) } : {}),
    ...(was && typeof was === "object" ? { calledBack: { kind: was.kind || "complete", yards: Number.isFinite(was.yards) ? was.yards : 0, td: !!was.td } } : {}),
  };
}

function cleanSnap(sn) {
  if (!sn || !sn.grade || !sn.result) return null;
  // What the result bar said of it, for the menus.
  const told = sn.told && typeof sn.told.outcome === "string" && typeof sn.told.reason === "string" ? { outcome: sn.told.outcome.slice(0, 80), reason: sn.told.reason.slice(0, 400), ...(typeof sn.told.down === "string" && sn.told.down ? { down: sn.told.down.slice(0, 20) } : {}) } : null;
  return {
    concept: sn.concept || "",
    ...(sn.called ? { called: String(sn.called) } : {}),
    ...(told ? { told } : {}),
    ...keptMoment(sn),
    coverage: sn.coverage || sn.grade.coverage || "",
    firstDown: !!sn.firstDown,
    result: {
      kind: sn.result.kind || "incomplete",
      yards: Number.isFinite(sn.result.yards) ? sn.result.yards : 0,
      td: !!sn.result.td,
      ...keptFlag(sn.result),
    },
    grade: {
      play: sn.grade.play ?? null,
      ceiling: sn.grade.ceiling ?? null,
      label: sn.grade.label || "",
      coverage: sn.grade.coverage || sn.coverage || "",
    },
  };
}

export function snapshotDaily(game, dateKey) {
  if (!game || game.mode !== "daily" || game.over) return null;
  if (!Number.isInteger(game.index) || game.index <= 0 || game.index >= game.total) return null;
  if (!Array.isArray(game.snaps) || game.snaps.length !== game.index) return null;
  const snaps = game.snaps.map(cleanSnap);
  if (snaps.some((x) => !x)) return null;
  const s = game.stats || {};
  return {
    dateKey: game.options.dateKey || dateKey,
    draw: DAILY_DRAW,
    playbook: game.options.playbook,
    total: game.total,
    index: game.index,
    stats: {
      att: Number(s.att) || 0,
      comp: Number(s.comp) || 0,
      yds: Number(s.yds) || 0,
      td: Number(s.td) || 0,
      ints: Number(s.ints) || 0,
      sacks: Number(s.sacks) || 0,
    },
    snaps,
  };
}

export function savedDailyFor(prefs, dateKey, playbook) {
  const rec = prefs && prefs.dailyResume && prefs.dailyResume[dateKey];
  if (!rec || rec.playbook !== playbook) return null;
  if (rec.draw !== DAILY_DRAW || rec.dateKey !== dateKey) return null;
  if (!Number.isInteger(rec.index) || !Number.isInteger(rec.total)) return null;
  if (rec.index <= 0 || rec.index >= rec.total) return null;
  if (!Array.isArray(rec.snaps) || rec.snaps.length !== rec.index) return null;
  return rec;
}

export function saveDailyResume(prefs, game, dateKey) {
  if (!prefs || !dateKey) return false;
  const day = (game && game.options && game.options.dateKey) || dateKey;
  const snap = snapshotDaily(game, day);
  if (!snap) return clearDailyResume(prefs, day);
  const was = prefs.dailyResume && typeof prefs.dailyResume === "object" ? prefs.dailyResume : {};
  const at = (r) => (Number.isFinite(r.savedAt) ? r.savedAt : 0);
  const others = Object.entries(was)
    .filter(([k, r]) => k !== day && r && savedDailyFor(prefs, k, r.playbook))
    .sort(([, a], [, b]) => at(b) - at(a))
    .slice(0, RESUME_DAYS - 1);
  const newest = others.length ? at(others[0][1]) : 0;
  prefs.dailyResume = { ...Object.fromEntries(others), [day]: { ...snap, savedAt: Math.max(Date.now(), newest + 1) } };
  return true;
}

export function clearDailyResume(prefs, dateKey) {
  if (!prefs || !prefs.dailyResume) return false;
  if (!dateKey || !(dateKey in prefs.dailyResume)) return false;
  delete prefs.dailyResume[dateKey];
  return true;
}

export function applyDailyResume(game, saved) {
  if (!game || !saved || game.mode !== "daily") return false;
  if (saved.playbook !== game.options.playbook) return false;
  if (saved.draw !== DAILY_DRAW || saved.dateKey !== game.options.dateKey) return false;
  if (saved.total !== game.total || saved.index <= 0 || saved.index >= game.total) return false;
  if (!Array.isArray(saved.snaps) || saved.snaps.length !== saved.index) return false;
  game.snaps = saved.snaps.map(cleanSnap).filter(Boolean);
  if (game.snaps.length !== saved.index) return false;
  game.stats = {
    att: Number(saved.stats && saved.stats.att) || 0,
    comp: Number(saved.stats && saved.stats.comp) || 0,
    yds: Number(saved.stats && saved.stats.yds) || 0,
    td: Number(saved.stats && saved.stats.td) || 0,
    ints: Number(saved.stats && saved.stats.ints) || 0,
    sacks: Number(saved.stats && saved.stats.sacks) || 0,
  };
  game.index = saved.index;
  game.over = false;
  game.rating = passerRating(game.stats);
  return true;
}
