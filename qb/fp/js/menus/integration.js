// How the menus sit with the HUD, the tutorial and the other parts of the
// game that draw over play.
//
// `api`: {
//   shell, host, info(), open(what, arg), guide(), ask(q, yes),
//   ready()     joins the other parts' settings now,
//   exposed     window.fpMenus, to add calls to,
//   refresh()   builds the start menu again if it is showing.
// }
//
// Optional, beside the three below:
//   key(ev, code, s)   a key in an open menu; true when it was taken.
//   offer(act, g)      the tutorial action screens get ({ label, go }), or null.
//   start(g, { inGame, state, ask, daily })   true when it started the tutorial itself.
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
