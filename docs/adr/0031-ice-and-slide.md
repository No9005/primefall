# Ice and Slide

**Status:** Proposed. Decided with the product owner in chat; not built yet. Concept and first layout of the map that uses it: `docs/design/ice-field/map-concept.md`.

## Context

The Notstrom Map gives terrain one job: Cover and Line of Sight. `docs/design/game-goals.md` names a problem the Grid cannot solve alone: with 8-direction movement every lane to a zone is equally long, so a side route gives no advantage. The second map (Polarnacht, a snow field) needs terrain that changes how Heroes move, without a die and without a new card.

## Decision

**Ice** is a terrain layer of a tile, additive to everything else on it. A tile can be Floor, Prime Zone, Outpost, Cover or a Wreck and Ice at once. Placed Cover (ADR 0023) can be put on Ice and does not remove it.

**Slide:** a Move that ends on an Ice tile carries on one more tile, in the direction of its last step (a diagonal step slides diagonally).

- The extra step follows the step rules of ADR 0020: a Wall, a Wall corner, a Hero, or the closed Prime Zone stops it, and the Hero stays on the Ice tile. Cover tiles can be entered, so a Hero can Slide into Cover.
- Only the end of a Move counts. Walking over Ice, starting on it, and Wait do nothing.
- A Slowed Move does not Slide: Slow takes the speed away. Charge, Pull and Knockback do not Slide either (a later test, see Open).
- The Slide is the last step of the Move's path. A Move that was stopped before its destination does not Slide. When the walk is shortened because two Heroes would end on one tile (ADR 0013), the Slide step is the first to go.
- One tile, never more. A Hero that Slides onto another Ice tile stays there.
- Planning shows the tile the Hero will end on after the Slide, not the Ice tile that was tapped.

## Considered Options

- **Slide until the Ice ends.** Rejected: the end tile would depend on the shape of the pool and a long lane would move a Hero across the map, so a plan could not be read.
- **Slide when a Move passes over Ice.** Rejected: Ice would be a tripwire for every route, and Slide would stop being a choice.
- **Placed Cover replaces Ice.** Rejected by the owner: the layers stay additive. The consequence is accepted: a Hero that ends a Move on Cover that lies on Ice Slides off it, unless something blocks the Slide. Such a tile is a good place to Wait on and a poor place to arrive on.

## Consequences

- A Move along an Ice lane reaches up to 4 tiles instead of 3. This is the intended lever for flanks and for the Home Flank of the Polarnacht Map; the Rusher, Flanker and fairness gauges of `game-goals.md` measure whether it breaks the balance.
- Ice is data of the Grid next to `wrecks` (`Grid.ice`), not a `TileKind`, so it can lie on a Prime Zone tile like a Wreck does. Rules, AI (`navigation.ts`, `planner.ts`) and the move preview read `movePath`, which must include the Slide step; they never work it out again.
- A Slide is one more `Step` event of the Move, so the Resolution still explains cause and effect.
- Extends ADR 0013 (walks) and ADR 0020 (steps and Cover); contradicts neither.
- `GLOSSARY.md` has the terms Ice, Slide, Home Flank and Polarnacht Map.

## Open

- Knockback and Pull onto Ice (a Slide of forced movement). Off in version 1; the Bruiser's tools are measured with Ice first.
- Whether the Slide is worth a one-line hint on the Hero's Move card or only in the preview.
