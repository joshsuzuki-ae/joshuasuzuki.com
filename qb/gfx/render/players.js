// anim/players.js still imports the prototype's older players for its
// stand-in option. They are not shipped.
const gone = () => { throw new Error("gfx: stand-in players are not available"); };
export const loadPlayers = async () => gone();
export const createPlayers = gone;
