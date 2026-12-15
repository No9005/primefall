// Builds what a Squad and a Seat may know from the full Match State (ADR 0017): Fog of War, Ghosts, Zones.

import { ROUND_LIMIT } from "../rules/numbers";
import { type SeatId, SquadId, squadOfSeat } from "../rules/squads";
import { type AllyView, type EnemyView, type HeroView, type SeatView, type SquadView, Visibility, type ZoneView } from "./views";
import { type GridPosition, gridOf, withZoneClosed } from "../rules/notstrom-map";
import { areaTiles, type HeroState, type MatchState, zonesOf } from "./match";
import { canSquadSee, canSquadSeeHero } from "./sight";

/** The Squad View of one Squad: its own Heroes only, with counts instead of Deck contents. */
export function buildSquadView(match: MatchState, squad: SquadId): SquadView {
  const heroes: HeroView[] = match.heroes
    .filter((hero) => hero.squad === squad)
    .map((hero) => ({
      id: hero.id,
      heroClass: hero.heroClass,
      position: { ...hero.position },
      deckCount: hero.deck.length,
      discardCount: hero.discard.length,
      exileCount: hero.exile.length,
      hand: [...hero.hand],
      exhausted: hero.exhausted,
      slowed: hero.slow > 0,
      hidden: hero.hidden > 0,
      marked: hero.marked > 0,
      scrap: hero.scrap,
    }));
  const enemies: EnemyView[] = match.heroes
    .filter((hero) => hero.squad !== squad)
    .map((hero): EnemyView => {
      const identity = { id: hero.id, heroClass: hero.heroClass };
      if (canSquadSeeHero(match, squad, hero)) {
        return {
          ...identity,
          visibility: Visibility.Visible,
          position: { ...hero.position },
          shield: hero.shield,
          deckCount: hero.deck.length,
          discardCount: hero.discard.length,
          exileCount: hero.exile.length,
          exhausted: hero.exhausted,
          hidden: hero.hidden > 0,
          slowed: hero.slow > 0,
          marked: hero.marked > 0,
          scrap: hero.scrap,
        };
      }
      const ghost = match.ghosts[squad][hero.id];
      if (ghost) return { ...identity, visibility: Visibility.Ghost, ...structuredClone(ghost) };
      return { ...identity, visibility: Visibility.Unknown };
    });
  const result = match.result ? { result: structuredClone(match.result) } : {};
  // Cover that was destroyed out of sight still looks intact to this Squad.
  const destroyedCover = match.knownDestroyedCover[squad].map((tile) => ({ ...tile }));
  // Placed Cover is known to the Squad that placed it and to a Squad that sees the tile.
  const wreckCover = match.knownWrecks[squad].map((tile) => ({ ...tile }));
  const placedCover = match.placedCover
    .filter((cover) => cover.squad === squad || canSquadSee(match, squad, cover.position))
    .map((cover) => ({ ...cover.position }));
  // `match.placedCover` is in the order of placing, so this is oldest first.
  const ownPlacedCover = match.placedCover.filter((cover) => cover.squad === squad).map((cover) => ({ ...cover.position }));
  const revealedAreas = match.revealedAreas
    .filter((area) => area.squad === squad)
    .map(({ center, size, remaining }) => ({ center: { ...center }, size, remaining }));
  // A Scrap Field is known to its Squad, and to the other Squad while it sees a tile of it.
  const scrapFields = match.scrapFields
    .filter((field) => field.squad === squad || areaTiles(match.grid, field.center, field.size).some((tile) => canSquadSee(match, squad, tile)))
    .map(({ center, size, remaining, squad: owner, casterId }) => ({ center: { ...center }, size, remaining, own: owner === squad, ...(owner === squad ? { casterId } : {}) }));
  // The enemy learns which area was scanned and for how long more: no contents, no Hero, not who looks.
  const scannedAreas = match.revealedAreas
    .filter((area) => area.squad !== squad)
    .map(({ center, size, remaining }) => ({ center: { ...center }, size, remaining }));
  const visibleTiles: GridPosition[] = [];
  for (let row = 0; row < match.grid.height; row++) {
    for (let col = 0; col < match.grid.width; col++) {
      if (canSquadSee(match, squad, { col, row })) visibleTiles.push({ col, row });
    }
  }
  const zones: ZoneView[] = zonesOf(match.grid).map((zone, i) => ({
    kind: zone.kind,
    tiles: zone.tiles.map((tile) => ({ ...tile })),
    value: zone.value,
    unlockRound: zone.unlockRound,
    active: match.round >= zone.unlockRound,
    ...match.zoneControl[i]!,
  }));
  return {
    squad, round: match.round, grid: withZoneClosed(gridOf(match.grid.map), match.grid.zoneClosed ?? false), roundLimit: ROUND_LIMIT, scores: { ...match.scores }, zones, ...result, destroyedCover, placedCover, ownPlacedCover, wreckCover, revealedAreas, scrapFields, scannedAreas, visibleTiles, heroes, enemies,
  };
}

/** The Hero a Seat controls: the Seat's index is the Hero's place in the Squad's Drop Point order. */
export function seatHero(match: MatchState, seat: SeatId): HeroState {
  const hero = match.heroes.filter((candidate) => candidate.squad === squadOfSeat(seat))[Number(seat.at(-1))];
  if (!hero) throw new Error(`Unknown Seat ${seat}.`);
  return hero;
}

/** The view of one Seat: the Squad View with the Hand of the Seat's own Hero only. */
export function buildSeatView(match: MatchState, seat: SeatId): SeatView {
  const { heroes, ...squadView } = buildSquadView(match, squadOfSeat(seat));
  const own = seatHero(match, seat).id;
  return {
    ...squadView,
    seat,
    ownHero: heroes.find((hero) => hero.id === own)!,
    allies: heroes.filter((hero) => hero.id !== own).map((hero) => Object.fromEntries(Object.entries(hero).filter(([key]) => key !== "hand")) as AllyView),
  };
}
