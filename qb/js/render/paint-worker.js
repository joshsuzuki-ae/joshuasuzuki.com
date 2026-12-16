// Paints the turf and crowd textures for a theme off the main thread, so a
// new game's colors never stall a frame.
import { buildTurf } from "./turf.js";
import { buildStadium } from "./stadium.js";

self.onmessage = (e) => {
  const { id, theme, ppy } = e.data;
  try {
    const turf = buildTurf(theme, ppy);
    const st = buildStadium(theme);
    const levels = turf.levels.map((c) => c.transferToImageBitmap());
    const crowd = st.crowd.map((c) => c.transferToImageBitmap());
    const end = st.end.map((c) => c.transferToImageBitmap());
    const clouds = st.clouds.transferToImageBitmap();
    self.postMessage({ id, turf: { levels, ppy: turf.ppy }, stadium: { light: st.light, people: st.people, crowd, end, clouds } }, [...levels, ...crowd, ...end, clouds]);
  } catch (err) {
    self.postMessage({ id, error: String(err) });
  }
};
