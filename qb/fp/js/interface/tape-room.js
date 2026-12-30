// The room the All-22 camera leaves under the backfield while a teach tape
// plays: the share of the picture's height its panel covers, for `ctx.under`
// (skyGoal in ../view.js).
//
// The panel is measured when a tape opens, when the picture changes size and
// when the panel itself does, never on every frame. Within one tape the room
// only grows, so a shorter caption after a taller one leaves the camera still.

// How far an entrance animation has the panel off its resting place, in px.
function slid(el) {
  if (typeof getComputedStyle !== "function") return 0;
  if (typeof el.getAnimations === "function" && !el.getAnimations().some((a) => a.playState === "running")) return 0;
  const cs = getComputedStyle(el);
  let y = 0;
  const ty = cs.translate && cs.translate !== "none" ? cs.translate.split(" ")[1] : "";
  if (ty && ty.endsWith("px")) y += parseFloat(ty) || 0;
  if (cs.transform && cs.transform !== "none" && typeof DOMMatrixReadOnly === "function") y += new DOMMatrixReadOnly(cs.transform).m42;
  return y * (el.currentCSSZoom || 1);
}

// Pixels from the panel's top edge to the foot of the stage. Nothing for a
// panel that is hidden or sits in the upper half of the picture.
export function coveredBy(panel, stage) {
  if (!panel || !stage || panel.hidden) return 0;
  const at = panel.getBoundingClientRect();
  if (!(at.height > 0)) return 0;
  const all = stage.getBoundingClientRect();
  const off = slid(panel);
  if (at.bottom - off < all.top + all.height / 2) return 0;
  return Math.max(0, Math.min(all.height, all.bottom - (at.top - off)));
}

export function createTapeRoom(panel, stage) {
  let of = null;
  let w = 0;
  let h = 0;
  let px = 0;
  let unseen = false; // the panel was not up yet when the tape opened
  const measure = () => {
    if (!of) return;
    unseen = !panel || !!panel.hidden;
    px = Math.max(px, coveredBy(panel, stage));
  };
  if (panel && typeof ResizeObserver === "function") new ResizeObserver(measure).observe(panel, { box: "border-box" });
  return {
    // `tape`: the teach tape playing (app.replay), or null. `size`: the picture's { w, h }.
    under(tape, size) {
      if (!tape) {
        of = null;
        return 0;
      }
      if (tape !== of || size.w !== w || size.h !== h) {
        of = tape;
        w = size.w;
        h = size.h;
        px = 0;
        measure();
      } else if (unseen && panel && !panel.hidden) measure();
      return px / Math.max(1, h);
    },
  };
}
