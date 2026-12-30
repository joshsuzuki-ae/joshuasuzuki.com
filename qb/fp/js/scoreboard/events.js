// Scores, turnovers and other moments on the stadium's board.
//
// `show(board, app)` is asked on every frame drawn, with the board the feed
// built (content.js). It returns that board or one of its own, made with
// liveBoard(), whose `live.event` the painter in
// js/gameday/scoreboard-event.js draws. `event.key` must change whenever
// what is drawn does, and the same object should come back while it doesn't.
export function createEvents() {
  return {
    show: (board, app) => board,
    // The board of a sideline view or a menu preview, as it is made.
    said: (board, game, sub) => board,
  };
}
