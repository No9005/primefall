// Match setup and the card economy of a Round (ADR 0007, ADR 0017). Pure and deterministic:
// every function returns a new Match State and all randomness comes from the seeded PRNG in it.

import { HAND_SIZE, type MatchRules, OUTPOST_UNLOCK_ROUND, OUTPOST_VALUE, PRIME_ZONE_UNLOCK_ROUND, PRIME_ZONE_VALUE } from "../rules/numbers";
import { type CardIndex, HERO_DECKS, HeroClass } from "../rules/cards";
import { SquadId } from "../rules/squads";
import { type MatchResult, type RevealedArea, type ZoneControl, ZoneKind } from "./views";
import { dropPointStartTiles, findTiles, type Grid, type GridPosition, gridOf, MapId, positionKey, tileAt, TileKind, withZoneClosed } from "../rules/notstrom-map";
import { recordSightings } from "./sight";

/** A scoring zone, read from the Notstrom Map. */
interface ZoneDefinition {
  kind: ZoneKind;
  tiles: readonly GridPosition[];
  value: number;
  unlockRound: number;
}

/** The tile groups of one kind: 4-connected tiles form one zone, in reading order. */
function tileGroups(grid: Grid, kind: TileKind): GridPosition[][] {
  const groups: GridPosition[][] = [];
  const seen = new Set<string>();
  for (const start of findTiles(grid, kind)) {
    if (seen.has(positionKey(start))) continue;
    const group: GridPosition[] = [];
    const open = [start];
    seen.add(positionKey(start));
    while (open.length > 0) {
      const tile = open.pop()!;
      group.push(tile);
      for (const next of [{ col: tile.col + 1, row: tile.row }, { col: tile.col - 1, row: tile.row }, { col: tile.col, row: tile.row + 1 }, { col: tile.col, row: tile.row - 1 }]) {
        if (tileAt(grid, next) !== kind || seen.has(positionKey(next))) continue;
        seen.add(positionKey(next));
        open.push(next);
      }
    }
    groups.push(group.sort((a, b) => a.row - b.row || a.col - b.col));
  }
  return groups;
}

const zonesByMap = new Map<MapId, readonly ZoneDefinition[]>();

/** The zones of the map a Grid was made from: the Prime Zone first, then the Outposts (the same order on every map). Values and unlock Rounds are the constants in numbers.ts. */
export function zonesOf(grid: Grid): readonly ZoneDefinition[] {
  const map = grid.map ?? MapId.Notstrom;
  let zones = zonesByMap.get(map);
  if (!zones) {
    const original = gridOf(map);
    zones = [
      ...tileGroups(original, TileKind.PrimeZone).map((tiles) => ({ kind: ZoneKind.PrimeZone, tiles, value: PRIME_ZONE_VALUE, unlockRound: PRIME_ZONE_UNLOCK_ROUND })),
      ...tileGroups(original, TileKind.Outpost).map((tiles) => ({ kind: ZoneKind.Outpost, tiles, value: OUTPOST_VALUE, unlockRound: OUTPOST_UNLOCK_ROUND })),
    ];
    zonesByMap.set(map, zones);
  }
  return zones;
}

export interface HeroState {
  id: string;
  squad: SquadId;
  heroClass: HeroClass;
  position: GridPosition;
  /** Top of the Deck is the end of the array. */
  deck: CardIndex[];
  hand: CardIndex[];
  discard: CardIndex[];
  exile: CardIndex[];
  /** Round-scoped: created by Shield cards, cleared at the end of every Resolution (ADR 0002). */
  shield: number;
  /**
   * Resolution ends left before Slow expires; 0 means not Slowed. Slow applied during a Resolution lasts
   * until the end of the next one, so it starts at 2. A Move that uses it up sets it to 0.
   */
  slow: number;
  /** Resolution ends left before Hidden expires (0: not Hidden); an Attack or being Marked ends it at once. */
  hidden: number;
  /** Resolution ends left before Marked expires (0: not Marked); a Marked Hero is Visible to the enemy Squad. */
  marked: number;
  /** Scrap (Tilly): a card of this Hero destroyed Cover this Round; her Scrap cards are stronger until the end of the Round. */
  scrap: boolean;
  /** Set after a Resolution that leaves the Deck and the Discard empty; an Exhausted Hero is out of the match (ADR 0006). */
  exhausted: boolean;
}

/** What a Squad last saw of an enemy Hero (Ghost memory, ADR 0005). */
interface GhostMemory {
  position: GridPosition;
  deckCount: number;
  discardCount: number;
  exileCount: number;
  lastSeenRound: number;
}

/** Cover a Hero put on a tile with a card; it stays until destroyed. `match.placedCover` keeps the order of placing, oldest first. */
interface PlacedCover {
  squad: SquadId;
  position: GridPosition;
}

/** A Scrap Field (Heavy Metal): Heroes that Move through its area are Slowed and take `damage` once per Move. */
export interface ActiveField extends RevealedArea {
  squad: SquadId;
  /** The Hero that made the field: the source of its damage. */
  casterId: string;
  /** The card, named in the events of its damage. */
  card: string;
  damage: number;
}

/** An area a Squad's Scout Drone reveals. */
interface ActiveReveal extends RevealedArea {
  squad: SquadId;
  /** Resolution ends left before the area is hidden again. */
  remaining: number;
}

/** The tiles of the Grid in a square `size` wide round `center`. */
export function areaTiles(grid: Grid, center: GridPosition, size: number): GridPosition[] {
  const reach = Math.floor(size / 2);
  const tiles: GridPosition[] = [];
  for (let row = center.row - reach; row <= center.row + reach; row++) {
    for (let col = center.col - reach; col <= center.col + reach; col++) {
      if (tileAt(grid, { col, row }) !== undefined) tiles.push({ col, row });
    }
  }
  return tiles;
}

/** Plain serializable data: it survives `JSON.stringify` / `JSON.parse` unchanged. */
export interface MatchState {
  seed: number;
  /** State of the seeded PRNG; advances with every shuffle. */
  rngState: number;
  round: number;
  heroes: HeroState[];
  /** Per Squad: Ghost memory of the enemy Heroes it has seen, by Hero id. */
  ghosts: Record<SquadId, Record<string, GhostMemory>>;
  /** The Grid as it is now: Cover can be destroyed during the match, so rules read Cover and Line of Sight from here. */
  grid: Grid;
  /** Per Squad: the destroyed Cover tiles it has seen destroyed or looked at since (Fog of War). */
  knownDestroyedCover: Record<SquadId, GridPosition[]>;
  /** Per Squad: the Cover left by Exhausted Heroes (`grid.wrecks`) that it has seen and not seen destroyed since. */
  knownWrecks: Record<SquadId, GridPosition[]>;
  placedCover: PlacedCover[];
  revealedAreas: ActiveReveal[];
  scrapFields: ActiveField[];
  /** Credits of each Squad. */
  scores: Record<SquadId, number>;
  /** Control of each zone of `zonesOf(grid)` after the last Resolution. */
  zoneControl: ZoneControl[];
  /** Resolutions left in which each zone gives no takeover bonus. */
  takeoverCooldown: number[];
  /** The tunable numbers of this match (the balance harness varies them). */
  rules: MatchRules;
  /** Set when a victory condition is met; the match accepts no further Rounds. */
  result?: MatchResult;
}

/** The Hero classes of a Squad in Drop Point order; a class may appear more than once. */
export type SquadComposition = readonly [HeroClass, HeroClass, HeroClass];

/** The default composition of both Squads. */
export const DEFAULT_SQUADS: Record<SquadId, SquadComposition> = {
  [SquadId.Left]: [HeroClass.Bruiser, HeroClass.Controller, HeroClass.Assassin],
  [SquadId.Right]: [HeroClass.Bruiser, HeroClass.Controller, HeroClass.Assassin],
};

/** A Hero id is unique in the match: `<squad>-<class>`, with `-2`, `-3` for the later Heroes of a class the Squad has more than once. */
function heroId(squad: SquadId, composition: SquadComposition, index: number): string {
  const heroClass = composition[index]!;
  const nth = composition.slice(0, index + 1).filter((other) => other === heroClass).length;
  return nth === 1 ? `${squad}-${heroClass}` : `${squad}-${heroClass}-${nth}`;
}

/** mulberry32: returns a number in [0, 1) and advances the state held in the Match State. */
function nextRandom(state: MatchState): number {
  state.rngState = (state.rngState + 0x6d2b79f5) >>> 0;
  let t = state.rngState;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

/** Fisher-Yates shuffle in place. */
function shuffle(state: MatchState, cards: CardIndex[]): void {
  for (let i = cards.length - 1; i > 0; i--) {
    const j = Math.floor(nextRandom(state) * (i + 1));
    [cards[i], cards[j]] = [cards[j]!, cards[i]!];
  }
}

/** Creates two Squads of three Heroes on their start tiles, each with a freshly shuffled Deck. */
export function createMatch(seed: number, rules: MatchRules = {}, squads: Record<SquadId, SquadComposition> = DEFAULT_SQUADS): MatchState {
  const grid = withZoneClosed(gridOf(rules.map), true);
  const zones = zonesOf(grid);
  const match: MatchState = {
    seed,
    rngState: seed >>> 0,
    round: 0,
    heroes: [],
    ghosts: { [SquadId.Left]: {}, [SquadId.Right]: {} },
    grid,
    knownDestroyedCover: { [SquadId.Left]: [], [SquadId.Right]: [] },
    knownWrecks: { [SquadId.Left]: [], [SquadId.Right]: [] },
    placedCover: [],
    revealedAreas: [],
    scrapFields: [],
    scores: { [SquadId.Left]: 0, [SquadId.Right]: 0 },
    zoneControl: zones.map(() => ({ contested: false })),
    takeoverCooldown: zones.map(() => 0),
    rules,
  };
  for (const squad of [SquadId.Left, SquadId.Right]) {
    const left = squad === SquadId.Left;
    const dropPoints = dropPointStartTiles(grid, left);
    squads[squad].forEach((heroClass, i) => {
      const deck = HERO_DECKS[heroClass].map((_, index) => index);
      shuffle(match, deck);
      match.heroes.push({
        id: heroId(squad, squads[squad], i),
        squad,
        heroClass,
        position: { ...dropPoints[i]! },
        deck,
        hand: [],
        discard: [],
        exile: [],
        shield: 0,
        slow: 0,
        hidden: 0,
        marked: 0,
        scrap: false,
        exhausted: false,
      });
    });
  }
  recordSightings(match);
  return match;
}

/**
 * When the Hero's Deck is empty and the Discard is not, shuffles the Discard (never the Exile) into the Deck.
 * Returns the number of cards shuffled, 0 when nothing happened.
 */
export function refillDeck(match: MatchState, hero: HeroState): number {
  if (hero.deck.length > 0 || hero.discard.length === 0) return 0;
  hero.deck = hero.discard;
  hero.discard = [];
  shuffle(match, hero.deck);
  return hero.deck.length;
}

/**
 * Starts the next Round: every Hero draws up to a Hand of 4 and keeps unused cards. When the Deck runs
 * out while drawing, the Discard is shuffled into it at once and drawing goes on.
 */
export function startRound(previous: MatchState): MatchState {
  const match = structuredClone(previous);
  match.round += 1;
  match.grid = withZoneClosed(match.grid, match.round < PRIME_ZONE_UNLOCK_ROUND);
  for (const hero of match.heroes.filter((candidate) => !candidate.exhausted)) {
    while (hero.hand.length < HAND_SIZE) {
      refillDeck(match, hero);
      if (hero.deck.length === 0) break;
      hero.hand.push(hero.deck.pop()!);
    }
  }
  recordSightings(match);
  return match;
}

/** A number in [0, 2^32) that only depends on the seed and the salt: the AI's source of variety (never `Math.random()`). */
export function seededHash(seed: number, salt: number): number {
  let h = Math.imul((seed >>> 0) ^ Math.imul(salt >>> 0, 0x9e3779b9), 0x45d9f3b);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h ^= h >>> 13;
  return h >>> 0;
}
