// The player's choice of how much the helmet camera moves (shake.js).
import { registerSetting, settingValue, settingChanged } from "../menus/settings.js";
import { SHAKE_LEVELS } from "./shake.js";

export const SHAKE_ID = "camera-shake";
const known = (v) => typeof v === "string" && Object.hasOwn(SHAKE_LEVELS, v);

// `calm` is a media query for reduced motion, or anything with `matches`.
// `asked` (?shake=full|reduced|off) holds until the player picks another.
// `changed` hears of every change.
export function createShakeSetting({ calm = null, asked = null, changed = () => {} } = {}) {
  let over = known(asked) ? asked : null;
  const offer = () => registerSetting({
    id: SHAKE_ID,
    group: "Game",
    order: 15,
    type: "choice",
    label: "Camera shake",
    options: [["full", "Full"], ["reduced", "Reduced"], ["off", "Off"]],
    default: calm && calm.matches ? "off" : "full",
    follows: true,
    hint: "How much the helmet view moves with you.",
    about: "Full adds the weight of your steps and a jolt when you're hit. Reduced keeps less than half of it. Off turns this motion off.",
    override: () => over,
    set: () => { over = null; },
    onChange: () => changed(),
  });
  offer();
  if (calm && calm.addEventListener) calm.addEventListener("change", () => { offer(); settingChanged(SHAKE_ID); changed(); });
  const level = () => settingValue(SHAKE_ID) || "off";
  return { level, gain: () => SHAKE_LEVELS[level()] || 0 };
}
