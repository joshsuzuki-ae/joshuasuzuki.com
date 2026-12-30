// The stadium between plays: bed.murmur, bed.excite, bed.roar.
// See ./index.js for the fields.
export default {
  name: "bed",
  kind: "stadium",
  // Decoded whole: every clip stays in memory anyway. Decoded by the clip,
  // a bed could wait on the old bank's clip of the same name and stay silent.
  lazy: false,
  index: () => new URL("../../../audio/bed/bank.json", import.meta.url).href,
  sprite: () => new URL("../../../audio/bed/bed.mp3", import.meta.url).href,
  credits: [
    'Stadium crowd: "Heerenveen Stadion.WAV" by Tuig (freesound.org/people/Tuig/sounds/34351), CC BY 4.0 (creativecommons.org/licenses/by/4.0), modified.',
  ],
};
