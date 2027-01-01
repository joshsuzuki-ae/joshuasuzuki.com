// Whether a tackle has been made at the moment drawn. From then on there
// is nothing left to read or throw. (A rewound tape carries the tackle
// before it happens.)
export const contactMade = (s) => !!s.tackle && s.t >= s.tackle.t0;
