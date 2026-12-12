import { observeSnap } from "../comparison/observe.js";
import { addDaily, dayKeyFor, emptyProfile, loadProfile, saveProfile, tallySnaps } from "../comparison/profile.js";
import { compareProfile, shareLine } from "../comparison/match.js";

// The game's side of the quarterback comparison: note each finished snap's
// tendencies, add a finished Daily to the running profile (once), and report
// both comparisons for the summary screen. No network: the profile lives in
// localStorage and the NFL table ships with the page.
export function createTendencies(storage = browserStorage()) {
  let profile = storage ? loadProfile(storage) : emptyProfile();

  const observations = (game) => game.snaps.map((s) => s.tendency).filter(Boolean);

  return {
    // Call once per recorded snap, while its final state is still at hand.
    observe(entry, state) {
      entry.tendency = observeSnap(state, entry.grade);
      return entry.tendency;
    },

    // Call when the Daily's last snap is recorded. Safe to call again.
    finishDaily(game) {
      if (!game.over || game.tendencyCounted !== undefined) return;
      const key = dayKeyFor(game.options.dateKey || game.seedKey, game.options.playbook);
      game.tendencyCounted = addDaily(profile, key, observations(game));
      if (game.tendencyCounted && storage) saveProfile(storage, profile);
    },

    // What the summary screen shows, and the line for the share text.
    report(game) {
      const todayProfile = tallySnaps(observations(game));
      const today = compareProfile(todayProfile);
      const running = profile.dailies ? compareProfile(profile) : null;
      return {
        today,
        todayProfile,
        running,
        runningProfile: profile,
        dailies: profile.dailies,
        counted: game.tendencyCounted === true,
        replay: game.tendencyCounted === false,
        share: shareLine(today),
      };
    },
  };
}

function browserStorage() {
  try {
    return globalThis.localStorage || null;
  } catch {
    return null; // storage blocked: the profile lasts the session
  }
}
