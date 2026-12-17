# Fog of War and Ghost Shot

> **Terminology:** `GLOSSARY.md` now calls the Spawn strips Drop Points (this record: Spawn). This record keeps its original words.

Primefall uses a squad-shared, enemy-only Fog of War with three visibility states: Visible, Ghost, and Hidden/Unknown. Terrain remains always visible; enemies are Visible only with current Line of Sight, appear as Ghosts at their last known position after losing sight, and are otherwise Hidden/Unknown.

All squad members share vision. Every Hero has a base sight range of 7 tiles; an enemy is Visible only if it is within sight range and has Line of Sight. The Assassin receives +2 sight range (9 tiles) while Hidden, can mark targets for the squad until the end of the next round, and has the Attack Ghost Shot, which targets a Ghost’s last known position. Ghost Shot does not guarantee a hit: it resolves only if an enemy occupies the targeted tile during resolution. Full Cover still blocks the shot and Half Cover reduces its damage by 1.

Normal attacks still require current Line of Sight, checked when the Attack fires; a normal Attack can only name a Visible enemy and only hits if the target is still visible then. Ghost Shot remains the way to hit a Ghost without sight. This preserves information as a valuable resource while giving the Assassin a high-risk tool to punish predictable movement.

The base sight range of 7 matches the Assassin's Long Shot range and keeps both Spawn areas (8 tiles from the nearest Prime Zone tile) out of sight of the Prime Zone.

## What a Squad is told of what it does not see (events)

The events of a Resolution follow the same rule: a Squad is told what its Heroes can see during that Tick, and no more. A Pull (ADR 0025) is the case that tells the most: the Squad of the pulled Hero always gets the slide, but not who pulled it when it cannot see that Hero; any other Squad gets only the tiles it sees (an enemy pulled out of the fog appears at the end tile, with no slide from the edge, so the tile it stood on is never given away). A Squad that is not told a tile does not get it in the event at all: the information never leaves the simulation. Control of each zone stays public (ADR 0024), so a zone that changes after a Pull the Squad did not see still changes with its normal callout. Knockback has the same kind of event and the same leak; it is not covered yet.

A Step is judged on its own, by its two tiles, not by where the Hero stands at the end of the Tick: a Squad is told a Step when it sees the tile the Hero stepped from or the tile it stepped to, and an unseen tile of that Step is left out of the event (an enemy that walks into sight appears on the first tile the Squad sees; one that walks out of it stops on the last). So an enemy that crosses sight and leaves again within one Tick is shown walking through, and it leaves a Ghost on the last tile the Squad saw it on. "Sees" is judged once per Tick, with every Hero standing where the Tick leaves it, the same for both Squads and for human and AI Seats; the simulation itself is unchanged, only what a Squad is told.

## Status

accepted. Revised: Overdrive is removed (ADR 0003); Ghost Shot is a normal Attack that can only target a Ghost's last known position (see `packages/game-core/src/rules/cards.ts`).
