// How the menus sit with the HUD, the tutorial and the other parts of the
// game that draw over play.
//
// `api`: { shell, host, info(), open(what, arg), guide() }.
export function integrate(api) {
  return {
    // A screen came up, or the menus closed (null).
    shown(root, s) {},
    // The game was left for the start menu.
    left() {},
    // The tutorial is about to start; `inGame` says whether one is running.
    guide(inGame) {},
  };
}
