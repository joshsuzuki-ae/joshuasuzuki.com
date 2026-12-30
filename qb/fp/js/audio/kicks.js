// Kicks in Situations. They are asked for by name, often after a play.

// kind: "fg" | "punt" | "pat" | "onside" | "kickoff", or undefined.
// sound(name, o) plays a field sound, o as field.play() takes it plus `minor`
// and `note` (fields for the log), and returns what sounded or null.
// `game` is what main.js lends, or null.
// Return false to leave the kick to the shared engine.
export function playKick(kind, { sound, bank, game }) {
  if (!bank.knows("kick")) return false;
  // Without the ball pack every kick sounds as it did.
  if (!bank.knows("punt")) sound("kick", {});
  else if (kind === "punt") sound("punt", { note: { kind } });
  // An onside kick is a short, checked strike into the turf.
  else if (kind === "onside") sound("kick", { gain: 0.8, speed: 1.08, note: { kind } });
  else sound("kick", kind ? { note: { kind } } : {});
  return true;
}

// A sound asked for by name after a kick and before the next down: the
// bounce just after an onside kick, or what a drawn kick asks for. `name` is
// a field sound, `since` seconds after the kick, `o` { delay, pan, gain }.
// Return undefined to play it as usual, or else what sounded (null: nothing).
export function kickSound(name, kind, since, o, { sound, bank, game }) {
  return undefined;
}
