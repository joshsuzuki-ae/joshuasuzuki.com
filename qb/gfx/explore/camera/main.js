import { createWorld } from "../../../js/gameday/world.js";
import { startViewer } from "./viewer.js";

startViewer(async (canvas) => {
  const world = createWorld(canvas);
  world.setQuality(0);
  return world;
});
