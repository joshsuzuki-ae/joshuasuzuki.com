// Line play and pass protection around the contact slot. The motion itself
// lives in pairs/fight/, where it is recorded for replays; this marks the
// men it has.
// See index.js for the hooks a layer may have.
const MINE = new Set(["set", "block"]);

export default function create() {
  return {
    base(m) {
      if (m.owned > 0 && m.took && MINE.has(m.took.kind) && !m.intent.eyes) m.layer = "line";
    },
  };
}
