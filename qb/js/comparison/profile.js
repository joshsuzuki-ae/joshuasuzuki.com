import { TRAITS, TRAIT_KEYS } from "./traits.js";

// A tendency profile is a set of running tallies: for each trait, how many
// chances the snaps offered (n), what he did with them (sum), what a
// quarterback with no leanings would have done with the same chances (exp)
// and how much that could differ by luck (var, for the measured traits). Today's
// profile is the tally of today's five; the running profile adds every Daily
// he has finished, once each, and is kept in localStorage.

export const PROFILE_STORE = "qb-game:tendencies:v1";
const PROFILE_VERSION = 1;
// Enough to remember well over a year of Dailies across all five playbooks.
const MAX_DAYS = 2500;
const FACTS = ["air", "time", "off", "right"];

export function emptyProfile() {
  const p = { v: PROFILE_VERSION, dailies: 0, snaps: 0, traits: {}, facts: {}, days: {} };
  for (const k of TRAIT_KEYS) p.traits[k] = { n: 0, sum: 0, exp: 0, var: 0 };
  for (const k of FACTS) p.facts[k] = { n: 0, sum: 0 };
  return p;
}

export function addObservation(profile, obs) {
  if (!obs) return profile;
  profile.snaps += 1;
  for (const t of TRAITS) {
    if (!tally(profile.traits[t.key], obs[t.key])) continue;
    profile.traits[t.key].exp += obs.expect && Number.isFinite(obs.expect[t.key]) ? obs.expect[t.key] : t.mean;
    profile.traits[t.key].var += obs.vary && Number.isFinite(obs.vary[t.key]) ? obs.vary[t.key] : t.noise || 0;
  }
  for (const k of FACTS) tally(profile.facts[k], obs[k]);
  return profile;
}

function tally(slot, value) {
  if (typeof value !== "number" || !Number.isFinite(value)) return false;
  slot.n += 1;
  slot.sum += value;
  return true;
}

// One Daily's snaps as a profile.
export function tallySnaps(observations) {
  const p = emptyProfile();
  for (const obs of observations) addObservation(p, obs);
  p.dailies = 1;
  return p;
}

// Adds a finished Daily to the running profile. Each Daily (a date and a
// playbook) counts once: replays don't move the profile.
export function addDaily(profile, dayKey, observations) {
  if (!dayKey || profile.days[dayKey]) return false;
  for (const obs of observations) addObservation(profile, obs);
  profile.days[dayKey] = 1;
  profile.dailies += 1;
  const keys = Object.keys(profile.days);
  if (keys.length > MAX_DAYS) for (const k of keys.sort().slice(0, keys.length - MAX_DAYS)) delete profile.days[k];
  return true;
}

export function dayKeyFor(dateKey, playbook) {
  return `${dateKey}:${playbook || "base"}`;
}

export function loadProfile(storage) {
  try {
    return reviveProfile(JSON.parse(storage.getItem(PROFILE_STORE)));
  } catch {
    return emptyProfile();
  }
}

export function saveProfile(storage, profile) {
  try {
    storage.setItem(PROFILE_STORE, JSON.stringify(profile));
    return true;
  } catch {
    return false; // private mode or a full store: the profile lasts the session
  }
}

// Anything saved by this version, checked field by field so a damaged or
// hand-edited save can't break the summary screen.
function reviveProfile(saved) {
  const p = emptyProfile();
  if (!saved || typeof saved !== "object" || saved.v !== PROFILE_VERSION) return p;
  const count = (v) => (Number.isFinite(v) && v >= 0 ? Math.floor(v) : 0);
  const slot = (into, from, trait) => {
    if (!from || typeof from !== "object") return;
    const n = count(from.n);
    if (!n || !Number.isFinite(from.sum)) return;
    into.n = n;
    into.sum = from.sum;
    // Saves from before these were kept per snap fall back to the trait's own values.
    if (trait) {
      into.exp = Number.isFinite(from.exp) ? from.exp : n * trait.mean;
      into.var = Number.isFinite(from.var) && from.var >= 0 ? from.var : n * (trait.noise || 0);
    }
  };
  for (const t of TRAITS) slot(p.traits[t.key], saved.traits && saved.traits[t.key], t);
  for (const k of FACTS) slot(p.facts[k], saved.facts && saved.facts[k]);
  if (saved.days && typeof saved.days === "object" && !Array.isArray(saved.days)) for (const k of Object.keys(saved.days)) p.days[k] = 1;
  p.dailies = Math.max(count(saved.dailies), Object.keys(p.days).length);
  p.snaps = count(saved.snaps);
  return p;
}
