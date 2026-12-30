// The player's choice of how much the helmet camera moves (shake.js).
import { registerSetting, settingValue, settingChanged } from "../menus/settings.js";
import { SHAKE_LEVELS } from "./shake.js";

export const SHAKE_ID = "camera-shake";
const known = (v) => typeof v === "string" && Object.hasOwn(SHAKE_LEVELS, v);

// `calm` is a media query for reduced motion, or anything with `matches`.
// `asked` (?shake=full|reduced|off) holds until the player picks another.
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
    hint: "How much the helmet view moves with you.",
    about: "Full adds the weight of your steps and a jolt when you're hit. Reduced keeps a little of it. Off gives the steadiest view.",
    set: () => { over = null; },
    onChange: () => changed(),
  });
  offer();
  if (calm && calm.addEventListener) calm.addEventListener("change", () => { offer(); settingChanged(SHAKE_ID); changed(); });
  return { level: () => over || settingValue(SHAKE_ID) || "off" };
}
