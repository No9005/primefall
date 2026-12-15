# Primefall

Primefall is a mobile-first, 2.5D tactical 3v3 game where teams plan simultaneously, commit commands, and resolve combat deterministically.

## Language

### Heroes and squads

**Hero**:
A controllable unit with a fixed deck, weapon range, and unique card set.
_Avoid_: Character, unit, champion

**Hero Name**:
The proper name of the Hero of a class, besides the class name: Max Overload (Bruiser), Tilly Turnover (Controller), Kit Crosshair (Assassin). Shown on the Hero Select and the BIO sheet; the planning and the rules use the class names. Both Squads have the same three Heroes, so a Hero Name does not tell the Squads apart (the Squad ring does).
_Avoid_: Callsign, nickname, character name

**Squad**:
A group of three Heroes fighting together.
_Avoid_: Team, faction

**Seat**:
A slot of a Squad that controls exactly one Hero. A match has six Seats, three per Squad. Each Seat is taken by a human or by the AI; a Seat that hands in no plan before the planning timer ends waits (its Hero queues Wait).
_Avoid_: Slot, player slot

**Lobby**:
The room where the Seats of a match are filled before it starts and which stays open afterwards for a rematch. Created by an invite link (its host fills the Seats, also with AI) or by Matchmaking.
_Avoid_: Room, party

**Matchmaking**:
The public waiting list that, after a short wait, puts the humans found (two to six) into a Lobby, alternating them between the Squads; the AI fills the other Seats. Not the Queue of a Hero's actions.
_Avoid_: Public queue, ranked queue

**Takeover**:
The AI plays a Seat whose human left or missed two Rounds in a row, until the human hands in a plan again.
_Avoid_: Autoplay, bot replacement

**Own Hero**:
The Hero of the Seat a human controls. It has its own ring colour on the board, so the board shows three colours: Own Hero, allied Heroes, enemy Heroes. Replaces the former Player Hero, which assumed one human per Squad.
_Avoid_: Player Hero, Avatar, main

**Hero Select**:
The screen where a human chooses the Hero of their Seat before a match. Any Hero may be chosen, also the same one twice in a Squad. Seats taken by the AI get the Heroes that no human of the Squad chose, so a solo match has a balanced Squad.
_Avoid_: Character select

**Exhaustion**:
The state of a Hero that has no card left in its Deck and its Discard at the end of a Resolution (cards in the Hand do not count). An exhausted Hero is out of the match: it acts no more, is no obstacle to Moves, and its tile becomes Half Cover until that Cover is destroyed.
_Avoid_: Death, KO, defeat

### Cards and resources

**Deck**:
The Hero’s finite collection of cards and its long-term life resource.
_Avoid_: Health, HP, life total

**Hand**:
The cards currently available to a Hero during planning.
_Avoid_: Hand cards, card pool

**Draw**:
Taking cards from the Deck into the Hand at the start of a round, up to a maximum hand size of 4.
_Avoid_: Refill, reload

**Discard**:
The pile of used, pitched, blocked, or otherwise spent cards. When the Deck is empty and a card must be taken from it, or at the end of a Resolution, the Discard is shuffled into the Deck (never the Exile).
_Avoid_: Trash, graveyard

**Exile**:
Permanent removal of a card from the current match.
_Avoid_: Banish, remove from game

**Pitch**:
Discarding a card to gain 1 Energy.
_Avoid_: Spend, burn, discard for energy

**Energy**:
A round-scoped resource produced by pitching cards; it is spent to play Attack and Utility effects and expires at the end of the round.
_Avoid_: Mana, action points

### Combat and defense

**Shield**:
A temporary defensive value that absorbs damage during the current round and disappears before the next round.
_Avoid_: Armor, barrier, HP

**Crossfire**:
A hit on a Hero by a different attacker in the same Tick or the Tick directly after a hit by another attacker on that Hero; it deals 1 extra damage.
_Avoid_: Flanking bonus, focus bonus

**Piercing Damage**:
Damage that does not use up Shield; it goes straight into Deck Damage. Cover still applies to it.
_Avoid_: True damage, armor piercing

**Deck Damage**:
Unblocked damage that removes cards from the top of the target’s Deck. One damage removes one card into the Exile; if the Deck runs out on the way, the Discard is shuffled into it and the damage goes on. If the Discard is empty too (the Hero's last cards are in its Hand), the damage that is left is unpaid: at the end of the Resolution it exiles that many of the cards the Hero used this Round instead of sending them to the Discard (ADR 0001).
_Avoid_: HP damage, wound

**Cover**:
Terrain a Hero can stand on that changes incoming attacks and visibility. Against attackers at Range 2 or more, Full Cover blocks the attack and Half Cover reduces damage by 1. Attackers at Range 1 ignore it.
_Avoid_: Obstacle, wall, terrain

**Hidden**:
A Hero state granted by certain Assassin Utility cards. A Hidden Hero stays concealed wherever it stands for two Resolutions, unless it attacks, takes damage or is Marked. A Scout Drone area (Site Survey) shows a Hidden enemy without ending Hidden.
_Avoid_: Stealth, invisible, camouflage

**Marked**:
A target state that makes an enemy visible to the marking Hero’s squad until the end of the next Resolution; every hit on a Marked Hero deals 1 more damage.
_Avoid_: Tagged, revealed, spotted

**Scrap**:
A Hero state of Tilly: one of her cards destroyed Cover earlier this Round. Her cards with a Scrap text work the stronger way until the end of the Round.
_Avoid_: Combo, charge

**Scrap Field**:
A 3 x 3 area made by Heavy Metal until the end of the next Resolution. A Move that starts in it is Slowed; every Move that starts in, passes or ends in it costs the Hero 1 damage.
_Avoid_: Trap, mine, Field

**Slow**:
A status effect that makes the affected Hero’s next Move cover half the distance, rounded down (a Move 3 becomes a Move 1). It lasts until the end of the next Resolution.
_Avoid_: Hinder, debuff

**Pull**:
A forced movement effect that moves the target directly toward the caster. The target stops at a wall, Full Cover, or another Hero.
_Avoid_: Hook, drag, grab

**Knockback**:
A forced movement effect that moves the target directly away from the caster, up to the stated number of tiles. The target stops at a wall, Full Cover, or another Hero.
_Avoid_: Shove, bump

**Minimum Range**:
The shortest distance at which an Attack can hit; closer targets cannot be hit by it. Some Assassin Attacks have a Minimum Range of 2 or 3.
_Avoid_: Dead zone, blind range

**Placed Cover**:
Cover that a Hero put on a tile with a card. It stays until it is destroyed; a Squad has at most three Placed Cover tiles at once and the oldest disappears when a fourth is placed.
_Avoid_: Temporary Cover, wall, barricade (a card name)

**Long Shot**:
An Assassin Attack with Range 3 to 7.
_Avoid_: Sniper shot, ranged finisher

### Battlefield and objectives

**Grid**:
The tile-based battlefield (45 by 25 on the Notstrom Map) used for movement, range, line of sight, and cover.
_Avoid_: Map, board, arena

**Line of Sight**:
The rule determining whether a Hero can see and target another Hero. Attacks require current Line of Sight in the Tick they fire.
_Avoid_: Vision, LOS

**Declared Target**:
A currently Visible enemy Hero that an Attack names in planning. It is checked in the Tick the Attack fires, and the Attack misses if the target is not allowed then (not visible, Exhausted, out of Range, without Line of Sight, or behind Full Cover).
_Avoid_: Locked target, auto-aim, lock-on

**Miss**:
An Attack that fails its check at fire time and does nothing. The Resolution log names the reason.
_Avoid_: Dodge, whiff

**Visible**:
An enemy Hero currently within Line of Sight and within the squad's sight range (7 tiles; 9 for a Hidden Assassin), or inside a Scout Drone area of the squad (a Hidden enemy there is Visible but stays Hidden). The squad can see its current position, Shield, and the number of cards in its Deck, Discard, and Exile.
_Avoid_: Spotted, revealed

**Ghost**:
The last known position of an enemy Hero that is no longer Visible, together with the Deck, Discard, and Exile counts last seen.
_Avoid_: Memory, echo

**Unknown**:
An enemy Hero with neither current Line of Sight nor a known last position. Nothing about its status is known.
_Avoid_: Hidden enemy, unseen

**Range**:
Distance in tiles, counted with diagonal neighbours at distance 1. Used for weapon range, sight range, and adjacency.
_Avoid_: Distance, reach

**Queue**:
The ordered actions a Hero has planned for one Round, at most four. One action is resolved per Tick.
_Avoid_: Command list, turn order

**Wait**:
A queue action in which a Hero does nothing for one Tick; it needs no card and takes a slot of the Queue.
_Avoid_: Skip, pass

**Tick**:
One simultaneous Resolution step in which each non-exhausted Hero processes the next action in its queue.
_Avoid_: Turn, phase

**Prime Zone**:
The central 5 by 5 zone, worth 2 Credits per Resolution. It is inactive (scores nothing) until Round 4.
_Avoid_: Point, base, capture zone

**Outpost**:
One of two 3 by 3 zones of the classic mode, on the centre column north and south of the Prime Zone, worth 1 Credit per Resolution to the Squad that controls it (ADR 0024). Active from Round 1.
_Avoid_: Capture point, flag, side zone

**Control**:
A Squad controls a zone when it has more non-exhausted Heroes in it than the other Squad (classic mode, ADR 0024).
_Avoid_: Capture, own, claim

**Contested**:
A zone with the same number of non-exhausted Heroes of both Squads in it, and at least one each. Nobody controls it and it scores for nobody (classic mode, ADR 0024).
_Avoid_: Neutral, locked, disputed

**Credits**:
The score of the classic mode (ADR 0024, called Credits there): the Heroes are mercenaries, and each Resolution a Squad is paid the value of every zone it controls. The first Squad to reach the threshold wins; after the Round Limit the higher amount wins. Credits are only the score: nothing is bought or spent with them.
_Avoid_: Credits, score points, money, coins, kills, health

**Round Limit**:
The maximum of Rounds per match (15). When it is played, the Squad with more Credits wins; equal points go to the Squad with more cards not in the Exile (Deck, Discard and Hand of all its Heroes); if still equal the match is a draw.
_Avoid_: Timeout, turn cap

**AI Style**:
A set of weights chosen per match from the match seed (for example Aggressive, Defensive, Flanker) that shifts how the AI scores its options.

**Overwatch Nest**:
A Full Cover tile (`O`) with a sightline towards the Prime Zone. The Notstrom Map has two of them, in its top half (ADR 0016).
_Avoid_: Sniper nest, camp spot

**Drop Point**:
One of the 2 by 5 strips of tiles at the left and right edge of the Grid where a Squad is landed and starts; no sight line leads from one Drop Point to the other (ADR 0016, where it is called Drop Point).
_Avoid_: Drop Point, base, start zone

**Notstrom Map**:
The first Primefall map, on board the ship Notstrom: a damaged cargo ship whose central reactor is the Prime Zone. Every map has a name of its own; "Notstrom" is both the ship and this map. Formerly called "Reactor Deck".
_Avoid_: Reactor Deck, Level, stage

**Polarnacht Map**:
The second Primefall map: an outdoor snow field under a polar night, where an expedition has set up barricades and beacons and dug a ring gate half out of the ice in the Prime Zone. Same 45 by 25 Grid and the same three zones as the Notstrom Map, but with Ice, no Overwatch Nests and a point-symmetric layout (ADR 0031).
_Avoid_: Snow map, ice map, ice field (the last is the folder name of its assets)

**Ice**:
Terrain of a tile that makes a Move ending on it Slide. It lies on top of the tile and changes nothing else: a Prime Zone, Outpost, Cover or Wreck tile can be Ice, and Placed Cover can be put on it (ADR 0031).
_Avoid_: Slippery tile, frozen tile, ice patch (the last is an art frame)

**Slide**:
The one extra tile a Move carries on when it ends on Ice, in the direction of its last step. It follows the normal step rules, so a Wall, a Wall corner or another Hero stops it, and Slowed Moves, Charge, Pull and Knockback do not Slide (ADR 0031).
_Avoid_: Momentum, skid, glide

**Home Flank**:
On the Polarnacht Map, the Outpost a Squad reaches over Ice and so faster than the other one. Each Squad has one; the Home Flank of one Squad is the far Outpost of the other (ADR 0031).
_Avoid_: Home base, own Outpost, spawn side

**Resolution**:
The deterministic simulation of all committed commands after both squads have planned.
_Avoid_: Turn, combat phase, action phase
