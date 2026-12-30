// Pads and bodies meeting: hit, hitHeavy, hitLight, clash, scuffle, sack.
// bodyfall keeps the old bank's takes. See ./index.js for the fields.
export default {
  name: "pads",
  kind: "field",
  index: () => new URL("../../../audio/pads/bank.json", import.meta.url).href,
  sprite: () => new URL("../../../audio/pads/pads.mp3", import.meta.url).href,
  sounds: {},
  credits: [
    'Tackle sounds: "Heavy Impacts" by RICHERlandTV (freesound.org/people/RICHERlandTV/sounds/232358), CC BY 4.0 (creativecommons.org/licenses/by/4.0), modified.',
  ],
};
