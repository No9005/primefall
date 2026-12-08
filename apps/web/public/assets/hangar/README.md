# The hangar of the Hero Select

The pictures of the hangar scene (`apps/web/src/hangar/hangar-scene.ts`, on the stage, ADR 0026; the screen is `HeroSelectScreen.tsx`) (design: `docs/design/decisions.md`, the Hero Select rows). The hangar is
drawn at 1280 pixels wide and shown at 960 design pixels; the Heroes are strips of frames drawn larger (Max 190, Tilly 136 and Kit 136 pixels
a frame, shown at 482, 345 and 345 design pixels).

| File | What |
|---|---|
| `hangar-wide.png` | the same picture continued on all four sides (2080 x 1052: 400 px to each side, 120 above, 200 below) so that a window of another shape (4:3 to about 3:1) has no bars; the continuation fades into the dark of the page. Made by `archive/hangar/tools/make_hangar_wide.py` (the screen's shade layers are taken into account); the screen uses this file instead of `hangar.png` |
| `lights-a.png` … `lights-d.png`, `lights-flicker.png` | the lamps and beacons that blink, added with `screen` |
| `fire.png`, `spark.png`, `guide.png` | a burning crystal past the door, the strip of a spark, the strip of the amber guide lights |
| `shade-back.png`, `shade-front.png`, `glow.png` | the dark shade behind and in front of the Heroes (it flickers), and the glow of the lamps |
| `name-<hero>.png`, `name-<hero>-selected.png`, `kit-ring.png` | the name plates on the floor, plain and chosen |
| `back.png`, `back-on.png`, `deploy.png`, `deploy-on.png` | BACK and DEPLOY (130 x 30, the confirm button; it was NEXT) in the menu style. `next.png` and `next-on.png` are no longer used |

The scene plays the atlases in `atlas/` (one per Hero). Tilly's is rendered from the rig of the match Hero (`docs/design/heroes/tools/export-hangar.mjs`, see `apps/web/scripts/ATLAS.md`); Max's and Kit's are packed from strips of frames. Those strips, and two pictures nothing draws any more (`hangar.png`, the source of `hangar-wide.png`, and `flap.png`), are in `archive/hangar/` at the repository root and are not shipped (see `archive/README.md`). The frame counts and times of the clips are in `apps/web/src/hangar/hangar-select.ts`; a test checks that every strip has the size its table says.
They were made on the design canvas; the sources are not in this repository yet.
