// The two Squads and their six Seats (ADR 0028): who plays where. A Seat controls one Hero; the index is the Hero's Drop Point order.
import type { HeroClass } from "./cards";

export enum SquadId {
  Left = "left",
  Right = "right",
}

/** A Seat: one of the three places of a Squad, each controlling one Hero (ADR 0028). The index is the Hero's Drop Point order. */
export type SeatId = `${SquadId}-${0 | 1 | 2}`;

export const SEAT_INDICES = [0, 1, 2] as const;

export const seatId = (squad: SquadId, index: 0 | 1 | 2): SeatId => `${squad}-${index}`;

/** The six Seats of a match, Left Squad first. */
export const ALL_SEATS: readonly SeatId[] = [SquadId.Left, SquadId.Right].flatMap((squad) => SEAT_INDICES.map((index) => seatId(squad, index)));

export const squadOfSeat = (seat: SeatId): SquadId => (seat.startsWith(SquadId.Left) ? SquadId.Left : SquadId.Right);

/** Who plays a Seat: a human who chose a Hero class, or the AI, which takes a class no human of the Squad chose. */
export type SeatSetup = { kind: "human"; heroClass: HeroClass } | { kind: "ai" };
