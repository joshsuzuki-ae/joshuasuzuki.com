// The crowd's answers: react.* and horn.
// See ./index.js for the fields.
export default {
  name: "reactions",
  kind: "stadium",
  index: () => new URL("../../../audio/reactions/bank.json", import.meta.url).href,
  sprite: () => new URL("../../../audio/reactions/reactions.mp3", import.meta.url).href,
  credits: [
    'Crowd reactions: "Football Crowd" recordings by Quistard, "3 Near misses" (freesound.org/people/Quistard/sounds/237674), "3 Near miss 2" (freesound.org/people/Quistard/sounds/237675), "Goal Cheer" (freesound.org/people/Quistard/sounds/237679), "Near miss Ooh 3" (freesound.org/people/Quistard/sounds/237682), "Near Miss ooh" (freesound.org/people/Quistard/sounds/237683), CC BY 3.0 (creativecommons.org/licenses/by/3.0), modified.',
    'Crowd reactions: "Football-crowd-near-miss-from-freekick.wav" by paulw2k (freesound.org/people/paulw2k/sounds/196464), CC BY 4.0 (creativecommons.org/licenses/by/4.0), modified.',
  ],
};
