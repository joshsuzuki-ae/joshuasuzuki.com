// The camera of the teach tape (app.replay): the play at half speed,
// stopping on the moments that decided it.

// `game` is what connectReplay() was given. `load(s)` reads the tape of
// state `s` (readPlay() in replay-tape.js) or gives null.
export function createTeach(game, load) {
  return {
    // Places the camera for this frame of the teach tape. True when it has;
    // false leaves the frame to view.js.
    update(s, dt) {
      return false;
    },
    // Called when a teach tape it was filming ends or is left.
    leave() {},
    // The camera to draw with.
    aim(cam) {
      return false;
    },
    // Men left out of the picture.
    hide(into) {
      into.clear();
    },
    // More for picture.draw().
    get extra() {
      return undefined;
    },
  };
}
