// The recorded sounds of transitions, and the heartbeat in slow motion.

// A transition's name -> its field sound. Others are played by the mixer.
export const MOVES = { "slow.in": "slowIn", "slow.out": "slowOut", "replay.in": "whoosh" };
export const BEAT = 0.8; // seconds between heartbeats in slow motion
export const FIRST_BEAT = 0.45;
// A cut while the play is still sounding gets less of a sweep.
export const moveGain = (name, busy) => (name === "replay.in" && busy ? 0.5 : 1);
