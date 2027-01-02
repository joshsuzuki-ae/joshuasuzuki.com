// Whether bodies near the helmet camera are taken out of the picture once
// the ball is gone. The default renderer keeps everyone drawn in live play
// and eases whoever crowds the camera aside (gfx/anim/mesh/), so nobody
// vanishes in one frame as the ball leaves. The standard renderer and
// replays hide them as before.
export const hidesNearLens = (picture, replay, filmed) => !picture.isNew || !!replay || !!filmed;
