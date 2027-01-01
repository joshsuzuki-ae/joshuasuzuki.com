// The quarterback's drop and pocket footwork. It is run from inside his
// own motion (../qb.js, see drop/work.js); this layer notes the path of a
// drop whose snap gives none, so that its replay lays the same steps.
// See index.js for the hooks a layer may have.
import { noteDrop } from "./drop/read.js";

export default function create() {
  return { frame(F) { noteDrop(F.play, F.ctx); } };
}
