// One color per read number, the same on the field, the panels and the buttons.
export const READ_COLORS = ["#ef5b3a", "#3b82f6", "#16a36f", "#a855f7", "#e0458f", "#d4a017"];

export function readColor(n) {
  return READ_COLORS[(n - 1) % READ_COLORS.length] || "#888";
}
