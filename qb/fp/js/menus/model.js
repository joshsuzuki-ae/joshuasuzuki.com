// The words the rail shows, shaped from the game's own data.
import { PLAYBOOKS, PLAYBOOK_ORDER, mechanicBlurb } from "../../../js/sim/playbooks.js";
import { GROUPS, ALL } from "../situation-words.js";

const TENDENCIES = [["underCenter", "Under center"], ["playAction", "Play action"], ["motion", "Motion"], ["rpo", "RPO"]];

// Dark team colors vanish on the scrim: near-black takes the trim, a deep
// color is lifted toward white.
const seen = (a, b) => {
  const c = [1, 3, 5].map((i) => parseInt(a.slice(i, i + 2), 16));
  const top = Math.max(...c);
  if (top < 60) return b || a;
  if (top >= 150) return a;
  return `rgb(${c.map((v) => Math.round(Math.min(255, (v * 160) / top + 20))).join(",")})`;
};
export const side = (look) => ({ city: look.city, color: seen(look.color, look.trim) });

export const books = () =>
  PLAYBOOK_ORDER.map((id) => {
    const b = PLAYBOOKS[id];
    return {
      id,
      name: b.displayName,
      short: b.displayName.replace(/-style$/, ""),
      identity: b.identity,
      qbStyle: b.qbStyle,
      color: seen(b.colors.primary, b.colors.secondary),
      tendencies: TENDENCIES.filter(([k]) => b.tendencies[k] != null).map(([k, label]) => [label, b.tendencies[k]]),
      count: b.plays.length,
      plays: b.plays.filter((p) => p.type !== "run").map((p) => p.name),
      note: b.mechanics && b.mechanics[0] ? mechanicBlurb(b.mechanics[0]) : "",
    };
  });

export const situations = () => ({
  count: ALL.length,
  groups: GROUPS.map((g) => [g.name, String(ALL.filter((s) => s.group === g.id).length)]),
});

export function dateWords(key) {
  const d = new Date(`${key}T12:00:00`);
  return Number.isNaN(+d) ? "" : d.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" });
}

export const KICKOFF = { day: "Afternoon", dusk: "Late afternoon", night: "Night" };
