// Gives the prototype's seats the flags the new stadium will supply.
export function tagSeats(seats) {
  return seats.map((s) => ({
    ...s,
    away: !s.upper && s.section === 13,
    club: !s.upper && s.row >= 18 && (Math.abs(s.x - 26.667) > 50) && s.y > 20 && s.y < 80,
    stand: s.section >= 90,
  }));
}
export const crowdOptions = (q) => (q.get("o") ? JSON.parse(q.get("o")) : {});
export const make = (args, q, create) => create(args);
