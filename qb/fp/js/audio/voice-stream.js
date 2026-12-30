// A coach's call whose words aren't all decoded. The radio opens at once:
// its squelch gives the first words a fifth of a second to arrive, and the
// rest are decoded in order while he talks and placed as they come in.
//
// If the opening words still miss their moment, the whole call moves back
// by that much (within the room the play clock leaves). A later word that
// misses its moment is left out. If the opening words take longer than the
// limit, the call goes on and the words still to come are filled in.

const OPENING = 0.45; // seconds of speech that must be in before the timeline is fixed
const MARGIN = 0.01; // seconds a word needs ahead of its moment
const GRACE = 0.03; // a word this late still plays
const IN_FLIGHT = 3;
const HURRIED = 12; // in flight once the opening words have timed out

// line: see decodeCall in qb/js/audio/engine.js.
// cache: { get(id), load(id) -> Promise<{buf, s} | null>, done() }.
// tell(detail): how it went, for the log. Times in ms: `waited` for the
// opening words, `delay` added to the call, `lead` the least any filled word
// had to spare.
// Returns a function that stops it.
export function feedCall(line, cache, tell = () => {}) {
  const clips = new Map(); // id -> clip, or null when it failed
  const queue = [];
  const asked = new Set();
  let segs = line.segs;
  let flying = 0;
  let settled = false;
  let over = false;
  let unarm = null;
  let wake = null;
  let filled = 0;
  let missed = 0;
  let lead = Infinity;
  let waited = 0;
  let by = 0;
  let most = IN_FLIGHT;
  const early = new Set();

  for (const { id } of segs) {
    if (asked.has(id)) continue;
    asked.add(id);
    if (line.whole(id)) clips.set(id, true);
    else {
      const c = cache.get(id);
      if (c) clips.set(id, c);
      else {
        queue.push(id);
        continue;
      }
    }
    early.add(id);
  }
  const opened = line.now();
  const opening = segs.filter((s) => s.at < segs[0].at + OPENING);

  function stop() {
    if (over) return;
    over = true;
    queue.length = 0;
    if (unarm) unarm();
    if (wake) wake();
    cache.done();
  }
  const live = () => {
    if (!over && !line.alive()) stop();
    return !over;
  };

  function settle() {
    if (settled || !live()) return;
    settled = true;
    if (unarm) unarm();
    unarm = null;
    const now = line.now();
    waited = now - opened;
    if (segs.length) {
      const late = now + MARGIN - segs[0].at;
      if (late > MARGIN) {
        by = Math.min(late, Math.max(0, line.room));
        // No room to wait: join where the captions are.
        if (late - by > GRACE) {
          const rest = line.rest(now - by + 0.03);
          missed += segs.length - rest.length;
          segs = rest;
        }
      }
    }
    line.settle(by);
    place();
  }

  // Places the words that are in, in the order they are said. One still out
  // holds back those after it only until its own moment has passed.
  function place() {
    if (!settled || !live()) return;
    if (wake) wake();
    wake = null;
    const now = line.now();
    let i = 0;
    for (; i < segs.length; i++) {
      const seg = segs[i];
      const ahead = seg.at - now;
      const c = clips.get(seg.id);
      if (ahead < -GRACE || c === null) {
        missed++;
        continue;
      }
      if (!c) {
        if (segs.slice(i + 1).some((x) => clips.get(x.id))) wake = line.after(place, (ahead + GRACE) * 1000 + 5);
        break;
      }
      if (!early.has(seg.id)) {
        filled++;
        lead = Math.min(lead, ahead);
      }
      line.say(seg, c === true ? null : c);
    }
    segs = segs.slice(i);
    if (segs.length) return;
    const ms = (x) => Math.round(x * 1000);
    tell({ filled, missed, waited: ms(waited), delay: ms(by), ...(filled ? { lead: ms(lead) } : null) });
    stop();
  }

  function arrived(id, c) {
    flying--;
    if (!live()) return;
    clips.set(id, c || null);
    if (!settled && opening.every((s) => clips.has(s.id))) settle();
    else place();
    pump();
  }
  function pump() {
    while (!over && flying < most && queue.length) {
      const id = queue.shift();
      // Too late for every place it is said.
      if (settled && !segs.some((s) => s.id === id && s.at - line.now() >= -GRACE)) continue;
      flying++;
      cache.load(id).then((c) => arrived(id, c));
    }
    if (!flying && !queue.length) place();
  }

  pump();
  if (opening.every((s) => clips.has(s.id))) settle();
  else {
    unarm = line.after(() => {
      most = HURRIED;
      settle();
      pump();
    }, line.limit);
  }
  return stop;
}
