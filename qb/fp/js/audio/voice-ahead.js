// Decides what speech to decode before it is asked for.

import { linesAhead } from "./ahead.js";

// voices: the voice cache. audio: the wrapped engine. hosted: its `hosted`.
// game(): what main.js lends, or null. log(cue, detail).
// May also return wrap(playCall): what plays a coach's call in its place.
export function createVoiceAhead({ voices, audio, hosted, game, log = () => {} }) {
  return {
    // Decodes ahead what this down is likely to need.
    prepare() {
      const g = game();
      const s = g && g.app.state;
      if (!s || s.phase !== "presnap" || !audio.enabled || !hosted.manifest) return;
      voices.prepare(hosted.takes(linesAhead(s, g.app.flow, audio.hasClip)));
    },
    // Each frame while sound is on.
    tick(dt) {},
  };
}
