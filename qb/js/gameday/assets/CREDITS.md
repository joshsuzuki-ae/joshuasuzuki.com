# Where the players come from

The two files in this folder are what Gameday's players are drawn from and
moved by. Both are built from free sources by the scripts in
`scripts/qb-mocap/`, and both rebuild byte for byte
(`scripts/qb-mocap/fetch-sources.sh` fetches the sources and prints the two
commands). Nothing here was bought, and nothing here is from Mixamo.

## `player.bin`: the character

Built from the male full-body character in **Universal Base Characters** by
**Quaternius** (<https://quaternius.com>, standard version from
<https://quaternius.itch.io/universal-base-characters>).

Licence: **CC0 1.0 Universal**, a public domain dedication
(<https://creativecommons.org/publicdomain/zero/1.0/>). CC0 asks for no
credit and puts no conditions on use, changes or redistribution. The game
credits Quaternius anyway.

What `pack-model.mjs` changes: the character is resized to the game's rig,
each corner is marked with the part of the uniform it wears, the jersey is
pushed out where pads would be, straight hems are cut (a belt and the cuffs
of the sleeves among them), number plates are laid on the chest and back, and
a second copy with about a fifth of the triangles is made for players far
from the camera and for shadows. The file is our own
packed format, not a model file other tools open.

## `mocap.bin`: the motion

Built from takes in the **Carnegie Mellon University Graphics Lab Motion
Capture Database** (<http://mocap.cs.cmu.edu>), in Bruce Hahne's BVH
conversion (cgspeed.com). `convert.mjs` lists the takes and what each is
used for.

Terms, from the database's own pages:

> This data is free for use in research projects. You may include this data
> in commercially-sold products, but you may not resell this data directly,
> even in converted form.

> The motion capture data may be copied, modified, or redistributed without
> permission.

The database asks for this acknowledgment, which the game shows under
"Credits" on its How to play screen (`qb/js/gameday/credits.js`):

> The data used in this project was obtained from mocap.cs.cmu.edu. The
> database was created with funding from NSF EIA-0196217.

The clips are part of the game, which is free. They are not offered or sold
as data.
