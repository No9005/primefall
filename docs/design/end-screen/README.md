# End screen: Victory and Defeat, art proposal

A proposal worked out with the product owner in a chat session; the issue that builds it is linked from the pull request that adds this folder. The pictures are **sketches to judge the direction**, not final assets.

| File | What |
|---|---|
| `victory.png`, `defeat.png` | The two screens (1280 x 592, the 320 x 148 scene scaled by 4), with title, menu rows and light streak |
| `draw.png` | The draw: the core stuck half-lit in cold light, the Heroes upright and spent, a shrug; the title "DRAW" in neutral colours |
| `victory-bob.gif` | Victory with the three Heroes bobbing (8 pictures, 110 ms each, loop) |
| `tools/` | The source: nothing here is drawn by hand |

## In the game

The end screens are built in `apps/web` from this proposal (issue #521): `src/end/end-scene.ts` (the scene: hall picture, Heroes, drifting sparks, the title picture), `src/end/EndScreen.tsx` and `end-screen.css` (the two menu rows, drawn by `src/title/PictureMenu.tsx` as on the start screen, and the facts, HTML over the scene), `src/end/end-menu.ts` (the rows' numbers), `src/end/EndDoors.tsx` with `end-doors.ts` and `end-doors.css` (the doors, an overlay of the UI layer because they have to cover the map's HUD), and `src/App.tsx` (`MatchScreen`: the doors shut over the last view of the match, the end screen takes its place behind them, they open).

The pictures in `apps/web/public/assets/end/` are made by `tools/make-end-art.py` (halls from `tools/render-scenes.cjs hallV hallD hallN`, the title letters, the menu rows, the door tiles). The Hero clips `cheer`, `kneel` and `shrug` are exported from the rigs (`docs/design/heroes/tools/export.mjs`). `?doors-freeze=<picture>` stops the doors at a picture for the screenshot tool (`npm run screenshots -w apps/web -- --scenario end-victory|end-defeat|end-draw`).

## What was decided

- **Live scene, not a baked film.** The Hero in the middle is the Hero the player chose, the other two are the partners, so a film would need 3 line-ups x 2 outcomes. A live scene combines a background with Hero clips (ADR 0026).
- **Frontal view** like the hangar: a hall in one-point perspective, the Prime Zone as an ellipse on the floor, the core hanging over it, "PRIME" and "ZONE" stencilled on the back wall.
- **Victory**: the core is the only warm light and blazes behind the Heroes, with rays and golden sparks; rim light on the Heroes; the Heroes cheer and bob.
- **Defeat**: the core is dead (a black ball with a glowing crack), red alarm lamps, smoke and sparks; the Heroes are kneeling or slumped. No grey veil over the Heroes: the exhaustion is told by pose and light.
- **Menu**: the title in the Primefall logo letters, then **Play Again** (highlighted: red pill and the red light streak through it, as on the start screen) and **Menu**. The gap between title and the first row is larger than between the two rows.
- The Hero's end line already exists (`apps/web/public/assets/audio/<hero>/voice/victory-*.mp3`, `defeat-*.mp3`), as does the end music (`archive/audio-source/music/end-music/`).

## How it is made

```
node docs/design/end-screen/tools/build-rigs.mjs             # the three Hero rigs into one script (.build/)
node docs/design/end-screen/tools/render-scenes.cjs vF dF    # the scenes, 320 x 148 px
python3 -I docs/design/end-screen/tools/compose.py           # victory.png, defeat.png
node docs/design/end-screen/tools/render-victory-bob.cjs     # the bobbing loop ...
python3 -I docs/design/end-screen/tools/compose.py --bob     # ... into victory-bob.gif
```

Needs a Chromium that Playwright can start, Pillow and NumPy.

| Where | What |
|---|---|
| `tools/variants.js` | The poses (`POSE`: cheering, slumped, kneeling) and each scene's lights and colours (`vF`, `dF`; `vA`, `vB`, `dA`, `dB` are the earlier iso-view proposals) |
| `tools/frontal.js` | The frontal hall: one consistent perspective (back wall at depth 1, 76 px from the middle, 18 px under and 52 px over the horizon), the Prime Zone ellipse, the core and its claw |
| `tools/scene.js` | The shared pipeline: room, light map (multiplied), glow and rays (added), Heroes with contact shadow and rim light, vignette; also the iso-view room made from the Notstrom tiles |
| `tools/compose.py` | Title letters (`chunky` from `docs/design/title/tools/make_title.py`), menu rows, streak, 256-colour cut without dither |

The Heroes are the rigs of `docs/design/heroes/tools/rigs/` in new poses (the pose parameters are the rigs' own tracks), so they stay the figures of the map and the hangar.

## The transition from the map

`tools/transitions.py` makes three previews (the map frame is `05-resolution-mid.png` of the screenshot tool; only the chosen GIF is committed, run the script for the others):

1. **Mosaic**: the map breaks into growing blocks, the end screen builds itself back up from them. The same for both outcomes, tinted gold or dark red.
2. **Light**: the Prime Zone's core decides. Victory: a ring of light grows from the core and the hall is inside it. Defeat: the ring shrinks to the core, black, then the hall returns red in flickering steps.
3. **Doors** (**chosen**, `transition-3-doors.gif` is committed): hazard-striped hangar doors shut over the map; where they meet, sparks fly and the picture shakes for a beat; then the doors open on the end screen with a gold or red light leaking through the gap.

## Open

- **The entrance** (flash of light, or an over-the-top fly-in of the title; the world is satirical) is to be tried before it is chosen.
- **Hero clips**: the rig bob is the baseline. Pixellab (`docs/design/heroes/pixellab-act/`) may make richer cheer clips; the trial plan has 18 generations left, about one per clip.
- **Camera**: a slight move towards the Heroes needs a clean whole-number pixel scale; to be checked in the build.
- Pose limits: Tilly's third arm hangs by hand-set angles in the defeat poses.
