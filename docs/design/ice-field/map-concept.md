# Polarnacht Map: concept and first layout

The second Primefall map, on the snow field of the tileset in this folder (`README.md`). Decided with the product owner in chat; the rules are in ADR 0031, the words in `GLOSSARY.md`. **Status: concept and a first layout; no code uses it.** The layout below is a draft to be measured, not a final picture.

## Pillars

1. **Same game, other ground.** Same 45 by 25 Grid, same zones as the Notstrom Map: Prime Zone 5 by 5 in the middle (columns 20 to 24, rows 10 to 14), an Outpost 3 by 3 north and south on the centre column, Drop Points at the edges. AI, camera and zone rules do not change. There are **no Overwatch Nests** on this map.
2. **Little Cover, wide open flats, enough room for ambushes.** Sparse barricades and cliffs leave big open snow fields (the kill zones); the cliffs, slabs and drifts at their edges are the pockets where a Squad waits in the Fog.
3. **Ice moves the fight (ADR 0031).** A Move that ends on Ice Slides one more tile. Ice lies on the flanks to speed a Squad up, and in the Prime Zone to make standing exactly where you want harder.
4. **Fair by rotation.** The layout is point-symmetric (180 degrees): tile (c, r) equals tile (44 - c, 24 - r). Both Squads face the same map, each from its own side. Left-right mirroring is not used on purpose, so the map does not look drawn with a ruler.

## Home Flank

Because of the rotation, each Squad has one Outpost it reaches over Ice and one it does not.

| Squad | Home Flank | How |
|---|---|---|
| Left | North Outpost | a frozen lake on the way (columns 10 to 13, rows 4 to 6) and an Ice run-in west of the Outpost (columns 19 to 20, rows 2 to 4) |
| Right | South Outpost | the same two pieces turned by 180 degrees (columns 31 to 34, rows 18 to 20; columns 24 to 25, rows 20 to 22) |

Each Squad can take its Home Flank early and cheaply. The other Outpost is a longer way over open snow and a commitment. That makes "take both" and "defend the Prime Zone" real decisions in Rounds 1 to 3, before the Prime Zone scores (Round 4). The other side of the same Ice is a hazard for the attacker: a Hero that runs into the Outpost over the run-in Slides to its far side, one tile deeper than planned.

## Ice in the Prime Zone

Two strips of three Ice tiles inside the zone: columns 21 to 23 on rows 11 and 13 (point-symmetric). The edge ring and the centre tile (22, 12) are bare. Entering the zone from the side ends one tile deeper on a strip; ending on the outer ring keeps a Hero where it was planned; a Hero that Slides out of a strip into the ring stops there. Holding the zone therefore means choosing the tile to stop on, and reading where the enemy will end up.

## Layout, first draft

Legend: `#` cliff (Wall), `F` Full Cover (barricade or boulder), `H` Half Cover (snowdrift or crate), `I` Ice, `P` Prime Zone, `X` Outpost, `S` Drop Point, `.` open snow.

```text
   012345678901234567890123456789012345678901234
 0 #############################################
 1 #...................#####...................#
 2 #.....##........#..IIXXX.........F..........#
 3 #.....##....HH..#..IIXXX..F......F..........#
 4 #...F.....IIII.....IIXXX..F.................#
 5 #...F.....IIII..##########..................#
 6 #.......F.IIII........#....##...............#
 7 #.......F.............#.....................#
 8 #...H........F...HH...........III...#.......#
 9 #...H........F.............F..III..H#.......#
10 #SS.......#....##...PPPPP...........#.....SS#
11 #SS.......#....##...PIIIP...##............SS#
12 #SS.......#....##...PPPPP...##....#.......SS#
13 #SS............##...PIIIP...##....#.......SS#
14 #SS.....#...........PPPPP...##....#.......SS#
15 #.......#H..III..F.............F........H...#
16 #.......#...III...........HH...F........H...#
17 #.....................#.............F.......#
18 #...............##....#........IIII.F.......#
19 #..................##########..IIII.....F...#
20 #.................F..XXXII.....IIII.....F...#
21 #..........F......F..XXXII..#..HH....##.....#
22 #..........F.........XXXII..#........##.....#
23 #...................#####...................#
24 #############################################
```

Parts, west half (the east half is the same turned by 180 degrees):

- **Anvil** (columns 15 to 16, rows 10 to 13): cliff block west of the Prime Zone. It breaks the long line along the middle rows and sends the Squads north or south of it. Its turned twin stands east of the zone.
- **Needles** (column 22, rows 6 to 7 and 17 to 18) and the **cliff band** under each Outpost (columns 16 to 25 on row 5, and its turn on row 19): they separate the Outposts from the Prime Zone, so no tile sees all three zone centres.
- **Ice**: the lake and the run-in of the Home Flank (above), a second lake (columns 12 to 14, rows 15 to 16 and its turn at columns 30 to 32, rows 8 to 9) in the open flat on the other side of the Anvil, and the two strips in the Prime Zone.
- **Pockets for ambushes**: the slabs in front of the Drop Points (column 4, rows 4 to 5; column 8, rows 6 to 7), the cliff pair west of the north Outpost (column 16, rows 2 to 3), the Full Cover pair (column 13, rows 8 to 9) and the drifts at the edges of the flats. Each lies next to an open stretch of at least 5 tiles.

## Measured against the rules of the concept

Measured with a throwaway script that follows `hasLineOfSight` of `packages/game-core`; the same checks become tests (below). Notstrom Map for comparison.

| Rule | Notstrom | This draft | Target |
|---|---|---|---|
| Sight blockers (Wall, Full Cover) of the interior | 12.9 % | 10.1 % | 9 to 11 % |
| Longest open straight run in a row or column | 26 | 23 | at most 24 |
| Lines of sight from a Drop Point to the other one | 0 | 0 | 0 |
| Tiles that see all three zone centres | 0 | 0 | 0 |
| Shortest way from a Drop Point to a zone edge (North Outpost, Prime Zone, South Outpost) | 19, 18, 19 | 19, 18, 19 | equal for both Squads |
| Ice tiles of the interior | 0 | 54 (5.5 %) | about 5 % |
| Tiles with Cover within a Move 3 | 71 % | 77 % | at least 60 % |

The last row is the draft's weak point: the Cover is more evenly spread than the concept wants. The next round of the layout should gather the Cover into fewer, bigger groups and widen the open flats until the figure is nearer 65 %. The shortest ways do not count a Slide; with Ice lanes the Home Flank is shorter by one tile per lane.

## Tests the map needs

Like `notstrom-map.test.ts` for this map: size, point symmetry, border of cliffs, no sight line between Drop Points, no tile that sees all three zone centres, zone sizes and places, equal distance from both Drop Points to every zone, no Ice on a Drop Point or in a Wall, the longest open run, and every tile reachable from both Drop Points. The Slide itself is tested through the Match Simulation (ADR 0031).

## What the code must do before this map can be played

1. A map choice. **Done in `game-core`:** `MatchRules.map` (`MapId`) picks the map, the Grid and its zones come from the match (`zonesOf(grid)`, `Grid.map`), and the layout above is `POLARNACHT_MAP` without Ice. **Still open in `apps/web`:** the board, camera, Prime Zone HUD and audio still read `NOTSTROM_MAP`, the renderer draws only the Notstrom tileset, and no screen offers the choice.
2. `Grid.ice` and the Slide in `movePath` / `resolveWalks` (ADR 0031), the Slide step as a `Step` event, and the move preview that shows the end tile.
3. The AI reads the same `movePath`; the balance harness gets the Polarnacht Map as a second field and is run for Rusher, Flanker, Holder and fairness (Left against Right within 5 %).
4. Rendering: tile-bound Ice (the Ice tile is `ice_tile_0..2` with the rim `ice_edge_n/e/s/w`, drawn in the atlas; the game has to place them from `Grid.ice`, with an edge on every side that faces no Ice; the `ice_patch` and `ice_pool` decals are not bound to the grid and are not the Ice of the rules), the cliffs, barricades and the ring gate from this folder's atlas.

## Art notes and open points

- Existing frames to use: `snow_*` (floor), `camp_floor_*` (Drop Points), `prime_floor`, `prime_edge_*`, `prime_corner_*`, `prime_ring`, `gate` with `gate_membrane_*` and `generator` (Prime Zone), `cliff_*` and `cliff_low_*` (cliffs), `half_cover_*` and `full_cover` (barricades), `shrub_*` and `stele_*` (decoration), `snow-near.png`, `snow-far.png`, `aurora.png`. The relic, pad, sled and track frames belong to missions that do not exist.
- The crashed capsule has no job without the Overwatch Nests. It may stand on a Full Cover tile as a landmark (keep its eight neighbours free of Cover), or be dropped from this map.
- Ice inside the Prime Zone must still read as the zone: the `prime_edge_*` band stays, and the Ice frames are drawn under the ring.
- The balance of the Home Flank is a hypothesis. If the Fairness gauge or the tug-of-war gauge of `game-goals.md` misses its target, the first changes are the length of the Ice run-ins and the size of the lakes, not the idea.
