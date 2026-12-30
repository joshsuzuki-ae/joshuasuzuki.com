// The ball: kick, bounce, snap, snapUnder, throw, lob, catch, tip, handoff.
// See ./index.js for the fields. This pack brings kicks and bounces; the
// rest keep the old bank's takes.
export default {
  name: "ball",
  kind: "field",
  index: () => new URL("../../../audio/ball/bank.json", import.meta.url).href,
  sprite: () => new URL("../../../audio/ball/ball.mp3", import.meta.url).href,
  sounds: {
    punt: { level: 2, carry: "play", rank: 3, vary: 0.04, or: "kick" },
    bounceSoft: { level: -2.5, carry: "body", rank: 2, vary: 0.08, or: "bounce" },
  },
  // Bounces after the first are lighter.
  choose: (name, cue) => (name === "bounce" && cue && cue.nth > 0 ? "bounceSoft" : null),
  credits: [
    "Football kicks: \"Field goal kicks and cheers\" by SoundsExciting (freesound.org/people/SoundsExciting/sounds/456706), CC BY 3.0 (creativecommons.org/licenses/by/3.0), modified.",
    "Football kicks: \"Kickin' around the ole' pigskin.flac\" by CGEffex (freesound.org/people/CGEffex/sounds/94172), CC BY 4.0 (creativecommons.org/licenses/by/4.0), modified.",
  ],
};
