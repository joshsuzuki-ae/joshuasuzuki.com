"use strict";

// Each floodlight bank hangs over a corner of its own, and a look can be
// tuned to the venue it is seen in (qb/gfx/weather/venues.js).

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const gfx = path.join(__dirname, "..", "qb", "gfx");
const load = (file) => import(pathToFileURL(path.join(gfx, file)).href);

test("the four floodlight banks stand over four corners", async () => {
  const { BANKS } = await load("weather/looks.js");
  const corners = new Set(BANKS.map((b) => `${Math.cos(b.yaw) > 0}|${Math.sin(b.yaw) > 0}`));
  assert.equal(corners.size, 4);
});

test("weather knows the venue each home team plays in", async () => {
  const { venueFor } = await load("weather/venues.js");
  assert.equal(venueFor({ homeKey: "KC" }).venue, "cauldron");
  assert.equal(venueFor({}).venue, null);
  if (!fs.existsSync(path.join(gfx, "stadium/venues.js"))) return;
  const { venueOf } = await load("stadium/venues.js");
  const { TEAMS } = await load("../js/render/teams.js");
  for (const homeKey of [...Object.keys(TEAMS), "OAK", "SD", "STL", "XYZ"]) assert.equal(venueFor({ homeKey }).venue, venueOf({ homeKey }).kind, homeKey);
});

test("a look's venue tuning reaches the build and its program key", async () => {
  const { forVenue } = await load("weather/venues.js");
  const L = { haze: 1, air: { start: 20, height: 90 }, venues: { open: { air: { height: 60 } }, DEN: { haze: 2 } } };
  const den = forVenue(L, { homeKey: "DEN" });
  assert.deepEqual(den.air, { start: 20, height: 60 });
  assert.equal(den.haze, 2);
  assert.equal(den.tuned, "open+DEN");
  assert.equal(forVenue(L, { homeKey: "KC" }).tuned, "");

  const group = await load("weather/look-night.js");
  const { weatherLook } = await load("weather/index.js");
  const N = group.looks["night-clear"], was = N.venues;
  N.venues = { halo: { exposure: 0.5 } };
  try {
    const out = await weatherLook("night").setup({ theme: { homeKey: "LAR" } });
    assert.equal(out.exposure, 0.5);
    assert.ok(out.hook.key.includes("halo"));
    assert.equal(out.weather.venue, "halo");
  } finally {
    if (was) N.venues = was; else delete N.venues;
  }
});
