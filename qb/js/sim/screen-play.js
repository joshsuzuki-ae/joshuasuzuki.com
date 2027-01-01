// Screens: how long each blocker's block can hold.
//
// Figures from NFL tracking: a lineman blocking in space on a screen holds
// about 1.4 s and a receiver or tight end about 2.1 s (1.7 and 2.5 s when a
// block counts until the two are 2.5 yards apart), with a wide spread either
// way. The game's timer runs only on blocks that were won, so it takes the
// looser figures and keeps their order.

// Seconds a won screen block holds, by the blocker's position.
export const SCREEN_HOLD = { OL: 1.7, TE: 2.5, RB: 2.0, FB: 2.0, WR: 2.5 };

export const SCREEN_PLAY = {
  win: { OL: 0.8, TE: 0.72, RB: 0.7, FB: 0.72, WR: 0.62 },
  // A receiver stalking a corner who has him in man has the harder job.
  manWin: 0.45,
  manHold: 2.2,
  spread: 0.4, // share either way of the hold
  early: 0.5, // share a block made before the throw holds
};
