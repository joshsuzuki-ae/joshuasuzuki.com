// What the menu and the HUD cues share: the cues asked for in one turn of
// the page, held until that turn is over, and a note of what was asked
// lately so that nothing guessed repeats it.

const books = new WeakMap();

// The note kept for one interface player (`inner`).
export function turnBook(inner) {
  let b = books.get(inner);
  if (!b) {
    b = {
      since: [], // cues asked for since the HUD last looked
      hud: null, // (names) => the one to play, set by the HUD's cues
    };
    books.set(inner, b);
  }
  return b;
}

export function noteAsked(book, name) {
  if (book.since.length < 8) book.since.push(name);
}

// Gathers what one turn asks for. `begin()` runs at the first ask and
// returns what `end(asked, begun)` is handed once the turn is over.
export function gather(begin, end, later = queueMicrotask) {
  let held = null;
  return (name) => {
    if (!held) {
      const mine = (held = { asked: [], begun: begin(name) });
      later(() => {
        held = null;
        end(mine.asked, mine.begun);
      });
    }
    held.asked.push(name);
  };
}
