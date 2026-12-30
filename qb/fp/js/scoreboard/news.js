// How a drive ended, in one set of words for the score bug and the
// stadium's board.
//   kind   a stable name for what happened
//   news   the board's headline
//   short  the score bug's label, or "" to keep the shared one
//   tone   "good" | "bad" | ""
const SAY = {
  try: ["2-PT TRY", "", ""],
  td: ["TOUCHDOWN", "", "good"],
  twoGood: ["2-PT GOOD", "2-Pt Good", "good"],
  twoFailed: ["2-PT FAILED", "2-Pt Failed", "bad"],
  patGood: ["TOUCHDOWN", "", "good"],
  patMissed: ["TOUCHDOWN", "", "good"],
  fg: ["FIELD GOAL GOOD", "", "good"],
  fgMiss: ["FIELD GOAL MISSED", "", "bad"],
  punt: ["PUNT", "", ""],
  int: ["INTERCEPTION", "", "bad"],
  pick6: ["PICK SIX", "Pick Six", "bad"],
  fumble: ["FUMBLE", "", "bad"],
  downs: ["TURNOVER ON DOWNS", "", "bad"],
  safety: ["SAFETY", "", "bad"],
  halftime: ["HALFTIME", "", ""],
  final: ["FINAL", "", ""],
  over: ["DRIVE OVER", "", ""],
};

function kindOf(game, ser) {
  if (game.pendingTwoPt) return "try";
  if (ser.pendingTry) return "td";
  const o = ser.over;
  if (!o) return "";
  if (o.kind === "clock") return ser.quarter === 2 && !o.final ? "halftime" : "final";
  if (o.kind === "td" && o.tryKind === "two") return o.tryGood ? "twoGood" : "twoFailed";
  if (o.kind === "td" && o.tryKind === "pat") return o.tryGood ? "patGood" : "patMissed";
  if (o.kind === "int" && o.points < 0) return "pick6";
  return Object.hasOwn(SAY, o.kind) ? o.kind : "over";
}

// { kind, news, short, tone, points } or null while the drive goes on.
// `points` are the offense's; below zero the defense scored.
export function outcomeOf(game, ser) {
  const kind = kindOf(game, ser);
  if (!kind) return null;
  const [news, short, tone] = SAY[kind];
  const points = ser.over ? ser.over.points || 0 : ser.pendingTry ? ser.points || 6 : 0;
  return { kind, news, short, tone, points };
}

export function newsOf(game, ser) {
  const o = outcomeOf(game, ser);
  return o ? [o.news, o.tone] : ["", ""];
}
