// Whether the picture takes the carrier down during the tackle
// (sim/contact.js), so that he lies on the turf when the play ends. While
// it doesn't, the fall is drawn after the end, and the wait for the replay
// (contact-flow.js) and the sound of the landing (audio/director.js) keep
// their earlier timing. A renderer that draws the fall early answers true
// here for the tackles it covers. `s` is the finished play, with s.tackle.
export const fallsEarly = (s) => false;
