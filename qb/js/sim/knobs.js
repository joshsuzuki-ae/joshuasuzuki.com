// The simulation's knobs, the same for every player of the Daily: the values
// from the research doc's section 10 plus a few simulation scalars. Times in
// seconds; "rushTime" scales every rush win time.
export const KNOBS = {
  disguiseRate: 0.18,
  tellAmount: 0.82,
  rotateTime: 0.32,
  // Read numbers on the receivers and short ghost routes after the snap.
  readAids: { readNums: true, ghost: 0.5 },
  rhythmWidth: 0.25,
  eyeSpeed: 7,
  // QB vision: sharp and peripheral half-angles (radians) and how long a
  // defender he stopped looking at stays where he last saw him (seconds).
  vision: { sharp: 0.42, periph: 1.25, memory: 1.8 },
  eyeLock: 0.7,
  eyeBite: 0.4,
  rushTime: 1.05,
  blitzRate: 0.28,
  ballHawk: 0.85,
  crowdNoise: 0.4,
  accuracy: 1,
  arm: 1,
  defReact: 1,
  banjo: 0.1,
  bustRate: 0.6,
  runCredibility: 0.6,
};

// A road game: the defense's building is loud, and the offense goes to a
// silent count about half the time.
export const ROAD_CROWD_NOISE = 0.8;
