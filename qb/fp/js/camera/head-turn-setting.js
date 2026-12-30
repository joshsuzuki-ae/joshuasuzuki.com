// The player's choice of how far the head turns on play action (head-turn.js).
import { registerSetting, settingValue, settingChanged } from "../menus/settings.js";
import { TURN_LEVELS } from "./head-turn.js";

export const TURN_ID = "head-turn";
const known = (v) => typeof v === "string" && Object.hasOwn(TURN_LEVELS, v);

// `calm` is a media query for reduced motion, or anything with `matches`.
// `asked` (?turn=full|reduced|off) holds until the player picks another.
export function createTurnSetting({ calm = null, asked = null } = {}) {
  let over = known(asked) ? asked : null;
  const offer = () => registerSetting({
    id: TURN_ID,
    group: "Game",
    order: 16,
    type: "choice",
    label: "Play-action head turn",
    options: [["full", "Full"], ["reduced", "Reduced"], ["off", "Off"]],
    default: calm && calm.matches ? "off" : "full",
    follows: true,
    hint: "How far your head turns away on a play fake.",
    about: "On bootlegs and other play action, Full turns your back to the defense through the fake and brings you round to your receivers. Reduced is a smaller, gentler turn. Off keeps your eyes downfield.",
    override: () => over,
    set: () => { over = null; },
  });
  offer();
  if (calm && calm.addEventListener) calm.addEventListener("change", () => { offer(); settingChanged(TURN_ID); });
  return { level: () => settingValue(TURN_ID) || "off" };
}

// What the player has asked for that the play hasn't taken yet.
export function turnAsked(st, values, s, choosing = false) {
  if (choosing) return "choose";
  if (st.early && st.early.of === s) return st.early.kind;
  return values.moveRelative === "view" ? "steer" : "";
}
