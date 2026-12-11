// What the QB says at the line, in each playbook's own code. He never names
// the coming play out loud: a kill is just the kill word (the second play
// from the huddle goes live), and an audible is a code word the offense
// learned in the meeting room. Unused codes are dummy calls, so the defense
// can't tell a live check from a dead one.
//
// For the voice recordings: `kill` and `codes` are in order of preference.
// The first kill word and the first AUDIBLE_PLAYS.length codes that have a
// clean clip are the live ones; the rest are spares and dummy calls. No word
// starts with "s" (the QB's voice slurs it), and none repeats a word the game
// already says at the line (Max protect, the Mike, play and coverage names).
// No live code or kill word repeats what his cadence, hard-count or
// dummy-call clips already say (CLIP_WORDS): those stay dead.

// Words already in his recorded cadence, hard counts and dummy calls.
export const CLIP_WORDS = ["Blue 80", "Green 19", "Black 42", "Black 80", "Blue 42", "Omaha", "Alert", "Easy", "Kill", "Hut", "Set"];

// The plays an audible can check to, in code order.
export const AUDIBLE_PLAYS = ["slantFlat", "stick", "smash", "verts", "curlFlat", "mesh", "flood", "drive", "dagger", "yCross", "rpo"];

export const CODE_BOOKS = {
  shanahan: {
    theme: "Colors and numbers",
    kill: ["Opposite", "Dead"],
    // Blue 80, Green 19 and Black 42 are the cadence and hard-count words the
    // QB already says, so they stay dead (spares) and never mean a play.
    codes: ["Red 42", "Gold 14", "Green 32", "White 88", "Brown 41", "Orange 23", "Purple 50", "Navy 12", "Red 90", "Blue 21", "Black 44", "Blue 80", "Green 19", "Black 42", "Gold 82", "Green 18", "White 30", "Brown 89", "Orange 11", "Purple 48", "Navy 24", "Red 15", "Blue 33", "Black 25"],
  },
  mcvay: {
    theme: "Cities",
    kill: ["Can", "Other"],
    // Omaha is one of his recorded dummy calls, so it stays dead.
    codes: ["Denver", "Boston", "Dallas", "Miami", "Austin", "Reno", "Tulsa", "Fresno", "Akron", "Dayton", "Boise", "Omaha", "Toledo", "Waco", "Macon", "Peoria", "Yuma", "Kenosha", "Laredo", "Mobile", "Orlando", "Memphis", "Nashville", "Fargo"],
  },
  mccarthy: {
    theme: "Names",
    kill: ["Check", "Change"],
    codes: ["Duke", "Hank", "Rex", "Buck", "Moose", "Ace", "Jake", "Tony", "Gus", "Ike", "Abe", "Bo", "Dutch", "Rocky", "Hugo", "Otto", "Felix", "Bruno", "Rocco", "Vince", "Wally", "Leo", "Mack", "Jumbo"],
  },
  reid: {
    theme: "Animals",
    kill: ["Flip", "Other"],
    codes: ["Tiger", "Bronco", "Cobra", "Eagle", "Viper", "Rhino", "Hornet", "Falcon", "Mako", "Jaguar", "Python", "Raven", "Bison", "Hawk", "Panther", "Gator", "Badger", "Coyote", "Mustang", "Wolf", "Lynx", "Pelican", "Buffalo", "Moose"],
  },
  johnson: {
    theme: "Phonetic alphabet",
    kill: ["Mirror", "Flip"],
    codes: ["Alpha", "Bravo", "Charlie", "Delta", "Echo", "Foxtrot", "Golf", "Hotel", "India", "Juliet", "Kilo", "Lima", "November", "Oscar", "Papa", "Quebec", "Romeo", "Tango", "Uniform", "Victor", "Whiskey", "X-ray", "Zulu", "Omega"],
  },
};

const DEFAULT_BOOK = "shanahan";
const book = (id) => CODE_BOOKS[id] || CODE_BOOKS[DEFAULT_BOOK];

// The kill word, said twice at the line ("Can, can!").
export function killWord(bookId) {
  return book(bookId).kill[0];
}

// The live code for a play, or null if it can't be checked to.
export function codeFor(bookId, concept) {
  const i = AUDIBLE_PLAYS.indexOf(concept);
  return i < 0 ? null : book(bookId).codes[i] || null;
}

// The spare codes: dummy calls that sound exactly like live ones.
export function dummyCodes(bookId) {
  return book(bookId).codes.slice(AUDIBLE_PLAYS.length);
}
