# Fog wipe: Hero Select to Notstrom Map

The transition from the hangar to the map (issue #481), chosen by the owner from six proposals (the "Nebelfront mit Lauf"). It is built in `apps/web/src/intro/fog-wipe.ts` (the timeline, pure functions of the progress `p`), `FogWipe.tsx` (the overlay that runs it), the hangar scene (the walk) and the board scene (the arrival zoom). A test steps the timeline; `npm run screenshots -w apps/web -- --scenario fog-wipe` stops the real app at six progress values.

## The picture

1. The three Heroes walk towards us: they come down the frame by 30 % of its height, spread sideways by 35 % of its width, grow by 90 % and bounce with each step. The name plates and Kit's ring fade out in the first third of the walk. The camera pushes in on the hangar by 10 % (slow at first).
2. A front of fog from the left closes over the picture: nine soft clouds (blue-grey, `172,190,214`), each starting a little later than the one before, and a thin veil of `#95a8c6` that closes the gaps. The Hero Select's BACK and NEXT fade out at the start.
3. At 52 % the fog is shut. The match is created behind it, the stage switches to the map, and the wipe **holds** until the map has drawn its first picture (plus 200 ms, at most 4 s).
4. The map comes out of the fog 12 % too large and settles to its size (ease-out). The last value is exactly 1, so no pixel is left uneven.

## Timeline (1600 ms when nothing waits)

| Progress | Time | Hangar | Fog | Map |
|---|---|---|---|---|
| 0 to 0.50 | 0 to 800 ms | the Heroes walk (ease in-out), camera 1.000 to 1.014 | clouds start from 0.0 and travel | none |
| 0.22 to 0.78 | | | the veil rises to 0.75 at 0.50 and falls again | |
| 0.52 | 832 ms | gone | shut (hold) | built zoomed at 1.12 |
| 0.52 to 1.00 | 832 to 1600 ms | | clouds clear to the right | 1.12 to 1.00 (ease-out) |

## Rules

- The fog is an overlay of the UI layer like the hangar doors of the end screen (it has to cover the HUD, which is DOM); the Heroes' walk and the map zoom are scene motion.
- Reduced motion: no fog, the screen changes at once (as before).
- While the wipe runs the overlay takes the taps. The map is preloaded from the tap on NEXT.
- No new Hero clip: the Heroes walk in the pose they stand in (idle or ready), scaled and bounced. A real walk-towards-us clip would replace that; see the open points of issue #481.
