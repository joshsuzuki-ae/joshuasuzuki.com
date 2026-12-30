// Keeps the shake (shake.js) out of what the page decides from the camera:
// whom to hide near the lens and where his eyes are taken to be. Once the
// picture has been aimed, `hold` puts the camera as it would be with the
// shake off in place of the drawn one, and `release` puts that back.
//
// That camera is also kept past the frame. On the frame after a switch to
// the film camera the page still reads the picture drawn from the helmet,
// and `lens` and `marks` answer for the kept one.
import { cameraOf, shaking } from "../view.js";

const KEYS = ["x", "y", "z", "yaw", "pitch", "roll", "fov"];

export function createStill() {
  const drawn = {};
  const kept = {};
  const laid = {};
  let held = null;
  let keeps = false;
  let apart = false;
  return {
    hold(view, cam, aspect) {
      held = null;
      keeps = apart = false;
      if (!shaking(view)) return false;
      for (const k of KEYS) drawn[k] = cam[k];
      cameraOf(view, 0, cam, aspect, true);
      for (const k of KEYS) kept[k] = cam[k];
      held = cam;
      keeps = true;
      return true;
    },
    release() {
      if (held) for (const k of KEYS) held[k] = drawn[k];
      held = null;
    },
    // Before any frame is drawn, whichever camera draws it.
    forget() {
      keeps = apart = false;
    },
    // This frame's marks were laid out from camera `c` (head-turn-tags.js).
    laidFrom(c) {
      for (const k of KEYS) laid[k] = c[k];
      apart = true;
    },
    // screen() and ground() of the last frame drawn, without its shake.
    lens(picture) {
      return keeps ? picture.instead(kept, drawn) : picture;
    },
    // Marks laid over players' heads on that frame, moved back by as far
    // as the shake moved each head. `players` is where they were drawn.
    marks(list, picture, lens, players) {
      if (lens === picture || !players) return list;
      // (Both lenses share one camera, so these are read first.)
      let from = null;
      if (apart) {
        const other = picture.instead(laid, drawn);
        from = list.map((m) => { const at = players.get(m.id); return at && at.head ? other.screen(at.head[0], at.head[1], at.head[2]) : null; });
        lens = picture.instead(kept, drawn);
      }
      return list.map((m, i) => {
        const at = players.get(m.id);
        if (!at || !at.head) return m;
        const was = from ? from[i] : picture.screen(at.head[0], at.head[1], at.head[2]);
        const is = lens.screen(at.head[0], at.head[1], at.head[2]);
        return was && is ? { id: m.id, x: m.x + (is.x - was.x), y: m.y + (is.y - was.y) } : m;
      });
    },
  };
}
