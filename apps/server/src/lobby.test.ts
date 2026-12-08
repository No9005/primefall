import { ALL_SEATS, HeroClass, type SeatId, seatId, SquadId } from "game-core";
import { type ClientMessage, ClientMessageType, ErrorReason, isSeatToken, LobbyPhase, type LobbySeat, LobbySeatKind, type ServerMessage, ServerMessageType } from "protocol";
import { describe, expect, it } from "vitest";
import { applyLobbyEvent, createLobby, createMatchmadeLobby, EMPTY_LOBBY_MS, FINISHED_LOBBY_MS, generateSeatToken, HOST_ARRIVAL_MS, type LobbyEnv, type LobbyResult, type LobbyState, lobbyDeadline, lobbyMessage } from "./lobby";
import { newBucket, RATE_BURST, takeMessage } from "./connections";

const L0 = seatId(SquadId.Left, 0);
const L1 = seatId(SquadId.Left, 1);
const L2 = seatId(SquadId.Left, 2);
const R0 = seatId(SquadId.Right, 0);
const T0 = 1_000_000;

let counter = 0;
const env = (now = T0): LobbyEnv => ({ now, newToken: () => `token-${String(++counter).padStart(2, "0")}-${"x".repeat(20)}`, newSeed: () => 42 });

class Harness {
  state: LobbyState = createLobby("ABC234", T0);
  last!: LobbyResult;
  /** Applies one event and keeps the new state. */
  do(message: ClientMessage, token?: string, now = T0): LobbyResult {
    this.last = applyLobbyEvent(this.state, { kind: "message", token, message }, env(now));
    this.state = this.last.state;
    return this.last;
  }
  join(name: string, now = T0): string {
    const result = this.do({ type: ClientMessageType.Join, name }, undefined, now);
    expect(result.token).toBeDefined();
    return result.token!;
  }
  seat(token: string, seat: SeatId): LobbyResult {
    return this.do({ type: ClientMessageType.ChooseSeat, seat }, token);
  }
  /** The person chooses their class in the Hero Select. */
  pick(token: string, heroClass: HeroClass = HeroClass.Bruiser): LobbyResult {
    return this.do({ type: ClientMessageType.PickHero, heroClass }, token);
  }
  /** The host takes the contract; everybody (the host last) chooses a class (Bruiser unless `classes` names one) and presses NEXT. Returns the last answer, which holds the start. */
  begin(host: string, classes: Record<string, HeroClass> = {}): LobbyResult {
    const taken = this.do({ type: ClientMessageType.StartMatch }, host);
    if (reason(taken) !== undefined) return taken;
    const everybody = [...this.state.members.filter((member) => member.token !== host && member.seat !== undefined), ...this.state.members.filter((member) => member.token === host)];
    for (const member of everybody) {
      this.pick(member.token, classes[member.token] ?? HeroClass.Bruiser);
      this.sign(member.token);
    }
    return this.last;
  }
  /** The person signs the contract (Ready). */
  sign(token: string, ready = true): LobbyResult {
    return this.do({ type: ClientMessageType.Ready, ready }, token);
  }
  disconnect(token: string, now = T0): void {
    this.state = applyLobbyEvent(this.state, { kind: "disconnect", token }, env(now)).state;
  }
}

const reason = (result: LobbyResult): ErrorReason | undefined => {
  const error = result.reply.find((message): message is Extract<ServerMessage, { type: "error" }> => message.type === ServerMessageType.Error);
  return error?.reason;
};
const seatsOf = (state: LobbyState): readonly LobbySeat[] => (lobbyMessage(state) as Extract<ServerMessage, { type: "lobby" }>).seats;
const kindOf = (state: LobbyState, seat: SeatId) => seatsOf(state).find((entry) => entry.seat === seat)!.kind;

/** A Lobby with two humans (host first) on opposite Squads. */
function twoHumans(): { lobby: Harness; host: string; guest: string } {
  const lobby = new Harness();
  const host = lobby.join("Host");
  const guest = lobby.join("Guest");
  lobby.seat(host, L0);
  lobby.seat(guest, R0);
  lobby.sign(guest);
  return { lobby, host, guest };
}

describe("creating and joining", () => {
  it("makes an open Lobby with six empty Seats and no host", () => {
    const state = createLobby("ABC234", T0);
    expect(state.phase).toBe(LobbyPhase.Open);
    expect(seatsOf(state).map((seat) => seat.kind)).toEqual(ALL_SEATS.map(() => LobbySeatKind.Empty));
    expect(state.hostToken).toBeUndefined();
  });

  it("gives a joiner a Seat Token, makes the first joiner host, and lets the token return to the same person", () => {
    const lobby = new Harness();
    const host = lobby.join("Host");
    const guest = lobby.join("Guest");
    expect(lobby.state.hostToken).toBe(host);
    expect(host).not.toBe(guest);
    lobby.seat(guest, R0);
    lobby.disconnect(guest);
    const back = lobby.do({ type: ClientMessageType.Join, name: "Whoever", seatToken: guest });
    expect(back.token).toBe(guest);
    expect(back.reply).toEqual([{ type: ServerMessageType.Joined, lobbyId: "ABC234", seatToken: guest, seat: R0 }]);
    expect(lobby.state.members).toHaveLength(2);
  });

  it("refuses an invalid name and a seventh person", () => {
    const lobby = new Harness();
    expect(reason(lobby.do({ type: ClientMessageType.Join, name: "<script>" }))).toBe(ErrorReason.InvalidName);
    for (let index = 0; index < ALL_SEATS.length; index += 1) lobby.join(`P${String(index)}`);
    expect(reason(lobby.do({ type: ClientMessageType.Join, name: "Late" }))).toBe(ErrorReason.LobbyFull);
  });

  it("never gives a Seat to a wrong token: it becomes a new person without a Seat", () => {
    const { lobby } = twoHumans();
    const result = lobby.do({ type: ClientMessageType.Join, name: "Thief", seatToken: "z".repeat(32) });
    expect(result.reply[0]).toMatchObject({ type: ServerMessageType.Joined });
    expect(result.reply[0]).not.toHaveProperty("seat");
    expect(result.token).not.toBe("z".repeat(32));
    expect(reason(lobby.do({ type: ClientMessageType.StartMatch }, "z".repeat(32)))).toBe(ErrorReason.NotSeated);
    expect(reason(lobby.seat("z".repeat(32), L1))).toBe(ErrorReason.NotSeated);
  });

  it("makes Seat Tokens that are random, valid and unrelated to the Lobby id", () => {
    const first = generateSeatToken(crypto.getRandomValues(new Uint8Array(24)));
    const second = generateSeatToken(crypto.getRandomValues(new Uint8Array(24)));
    expect(isSeatToken(first)).toBe(true);
    expect(first).not.toBe(second);
    expect(first.toUpperCase()).not.toContain("ABC234");
    // The Lobby message everybody gets holds no token.
    const { lobby, host } = twoHumans();
    expect(JSON.stringify(lobbyMessage(lobby.state))).not.toContain(host);
  });

  it("never shows a Seat Token in the Lobby message", () => {
    const { lobby, host, guest } = twoHumans();
    // An output's `token` only addresses the recipient; what a person receives is the message.
    const text = JSON.stringify(lobby.last.outputs.map(({ message }) => message));
    expect(text).not.toContain(host);
    expect(text).not.toContain(guest);
  });
});

describe("Seats", () => {
  it("lets people take Seats of any class, also the same class twice in a Squad", () => {
    const lobby = new Harness();
    const a = lobby.join("A");
    const b = lobby.join("B");
    expect(reason(lobby.seat(a, L0))).toBeUndefined();
    expect(reason(lobby.seat(b, L1))).toBeUndefined();
    expect(seatsOf(lobby.state).filter((seat) => seat.kind === LobbySeatKind.Human)).toHaveLength(2);
  });

  it("refuses a Seat another human or the AI holds, and moves a person who takes another Seat", () => {
    const { lobby, host, guest } = twoHumans();
    expect(reason(lobby.seat(guest, L0))).toBe(ErrorReason.SeatTaken);
    lobby.do({ type: ClientMessageType.AddAi, seat: L1 }, host);
    expect(reason(lobby.seat(guest, L1))).toBe(ErrorReason.SeatTaken);
    lobby.seat(guest, seatId(SquadId.Right, 2));
    expect(kindOf(lobby.state, R0)).toBe(LobbySeatKind.Empty);
    expect(kindOf(lobby.state, seatId(SquadId.Right, 2))).toBe(LobbySeatKind.Human);
  });

  it("frees the Seat of a person who leaves an open Lobby", () => {
    const { lobby, guest } = twoHumans();
    lobby.do({ type: ClientMessageType.Leave }, guest);
    expect(kindOf(lobby.state, R0)).toBe(LobbySeatKind.Empty);
    expect(lobby.state.members).toHaveLength(1);
  });
});

describe("the host", () => {
  it("is the only one who adds or removes AI Seats, in the Lobby phase only", () => {
    const { lobby, host, guest } = twoHumans();
    expect(reason(lobby.do({ type: ClientMessageType.AddAi, seat: L1 }, guest))).toBe(ErrorReason.NotHost);
    lobby.do({ type: ClientMessageType.AddAi, seat: L1 }, host);
    expect(kindOf(lobby.state, L1)).toBe(LobbySeatKind.Ai);
    expect(reason(lobby.do({ type: ClientMessageType.AddAi, seat: L1 }, host))).toBe(ErrorReason.SeatTaken);
    expect(reason(lobby.do({ type: ClientMessageType.AddAi, seat: L0 }, host))).toBe(ErrorReason.SeatTaken);
    expect(reason(lobby.do({ type: ClientMessageType.RemoveAi, seat: L1 }, guest))).toBe(ErrorReason.NotHost);
    expect(reason(lobby.do({ type: ClientMessageType.RemoveAi, seat: L0 }, host))).toBe(ErrorReason.NotSeated);
    lobby.do({ type: ClientMessageType.RemoveAi, seat: L1 }, host);
    expect(kindOf(lobby.state, L1)).toBe(LobbySeatKind.Empty);

    lobby.do({ type: ClientMessageType.StartMatch }, host);
    expect(reason(lobby.do({ type: ClientMessageType.AddAi, seat: L1 }, host))).toBe(ErrorReason.WrongPhase);
    expect(reason(lobby.do({ type: ClientMessageType.RemoveAi, seat: L1 }, host))).toBe(ErrorReason.WrongPhase);
  });

  it("hands over to the next connected human when the host disconnects or leaves, and keeps the role on a return", () => {
    const lobby = new Harness();
    const host = lobby.join("Host");
    const second = lobby.join("Second");
    const third = lobby.join("Third");
    lobby.disconnect(host);
    expect(lobby.state.hostToken).toBe(second);
    lobby.do({ type: ClientMessageType.Join, name: "Host", seatToken: host });
    expect(lobby.state.hostToken).toBe(second);
    lobby.do({ type: ClientMessageType.Leave }, second);
    expect(lobby.state.hostToken).toBe(host);
    lobby.disconnect(host);
    expect(lobby.state.hostToken).toBe(third);
  });

  it("tells the Lobby who the host is by Seat", () => {
    const { lobby } = twoHumans();
    expect(lobbyMessage(lobby.state)).toMatchObject({ hostSeat: L0 });
  });
});

describe("signing the contract (Ready)", () => {
  it("is shown in the Lobby message per human, and starts false", () => {
    const { lobby, host, guest } = twoHumans();
    const ready = (token: string) => (seatsOf(lobby.state).find((entry) => entry.seat === lobby.state.members.find((m) => m.token === token)!.seat) as Extract<LobbySeat, { kind: "human" }>).ready;
    expect(ready(guest)).toBe(true);
    expect(ready(host)).toBe(false);
    lobby.sign(guest, false);
    expect(ready(guest)).toBe(false);
  });

  it("needs a Seat, and only in the Lobby phase", () => {
    const lobby = new Harness();
    const watcher = lobby.join("Watcher");
    expect(reason(lobby.sign(watcher))).toBe(ErrorReason.NotSeated);
    const { lobby: playing, host } = twoHumans();
    playing.begin(host);
    expect(reason(playing.sign(host))).toBe(ErrorReason.WrongPhase);
  });

  it("is taken back when a person takes or changes a Seat", () => {
    const { lobby, guest } = twoHumans();
    lobby.seat(guest, seatId(SquadId.Right, 1));
    expect(lobby.state.members.find((member) => member.token === guest)!.ready).toBe(false);
  });

  it("keeps the host from starting until every other human has signed, with a reason", () => {
    const { lobby, host, guest } = twoHumans();
    lobby.sign(guest, false);
    expect(reason(lobby.do({ type: ClientMessageType.StartMatch }, host))).toBe(ErrorReason.NotReady);
    expect(lobby.state.phase).toBe(LobbyPhase.Open);
    lobby.sign(guest);
    expect(reason(lobby.do({ type: ClientMessageType.StartMatch }, host))).toBeUndefined();
    expect(lobby.state.phase).toBe(LobbyPhase.HeroSelect);
  });
});

describe("the host puts a human out (Kick)", () => {
  it("removes the human from the Lobby, tells them, and frees their Seat", () => {
    const { lobby, host, guest } = twoHumans();
    const result = lobby.do({ type: ClientMessageType.Kick, seat: R0 }, host);
    expect(result.outputs).toContainEqual({ token: guest, message: { type: ServerMessageType.Kicked } });
    expect(kindOf(lobby.state, R0)).toBe(LobbySeatKind.Empty);
    expect(lobby.state.members.some((member) => member.token === guest)).toBe(false);
  });

  it("is for the host only, not for the host's own Seat, not for an AI or an empty Seat, and not after the start", () => {
    const { lobby, host, guest } = twoHumans();
    expect(reason(lobby.do({ type: ClientMessageType.Kick, seat: L0 }, guest))).toBe(ErrorReason.NotHost);
    expect(reason(lobby.do({ type: ClientMessageType.Kick, seat: L0 }, host))).toBe(ErrorReason.NotSeated);
    expect(reason(lobby.do({ type: ClientMessageType.Kick, seat: L2 }, host))).toBe(ErrorReason.NotSeated);
    lobby.do({ type: ClientMessageType.StartMatch }, host);
    expect(reason(lobby.do({ type: ClientMessageType.Kick, seat: R0 }, host))).toBe(ErrorReason.WrongPhase);
  });

  it("lets a human who was put out join again as a new person (it is no ban)", () => {
    const { lobby, host, guest } = twoHumans();
    lobby.do({ type: ClientMessageType.Kick, seat: R0 }, host);
    expect(reason(lobby.do({ type: ClientMessageType.Ready, ready: true }, guest))).toBe(ErrorReason.NotSeated);
    expect(lobby.join("Guest")).not.toBe(guest);
  });
});

describe("the host moves people", () => {
  it("puts a human on an empty Seat, and the human has to sign again", () => {
    const { lobby, host, guest } = twoHumans();
    lobby.do({ type: ClientMessageType.MoveSeat, from: R0, to: L1 }, host);
    expect(lobby.state.members.find((member) => member.token === guest)).toMatchObject({ seat: L1, ready: false });
    expect(kindOf(lobby.state, R0)).toBe(LobbySeatKind.Empty);
  });

  it("swaps two humans, a human with the AI, and moves an AI Seat", () => {
    const { lobby, host, guest } = twoHumans();
    lobby.do({ type: ClientMessageType.MoveSeat, from: L0, to: R0 }, host);
    expect(lobby.state.members.find((member) => member.token === host)!.seat).toBe(R0);
    expect(lobby.state.members.find((member) => member.token === guest)!.seat).toBe(L0);
    lobby.do({ type: ClientMessageType.AddAi, seat: L1 }, host);
    lobby.do({ type: ClientMessageType.MoveSeat, from: L1, to: L0 }, host);
    expect(lobby.state.aiSeats).toEqual([L0]);
    expect(lobby.state.members.find((member) => member.token === guest)!.seat).toBe(L1);
    lobby.do({ type: ClientMessageType.MoveSeat, from: L0, to: seatId(SquadId.Right, 2) }, host);
    expect(lobby.state.aiSeats).toEqual([seatId(SquadId.Right, 2)]);
  });

  it("is for the host only, in the Lobby phase only, and needs someone on the Seat", () => {
    const { lobby, host, guest } = twoHumans();
    expect(reason(lobby.do({ type: ClientMessageType.MoveSeat, from: L0, to: L1 }, guest))).toBe(ErrorReason.NotHost);
    expect(reason(lobby.do({ type: ClientMessageType.MoveSeat, from: L1, to: L2 }, host))).toBe(ErrorReason.NotSeated);
    lobby.do({ type: ClientMessageType.StartMatch }, host);
    expect(reason(lobby.do({ type: ClientMessageType.MoveSeat, from: L0, to: L1 }, host))).toBe(ErrorReason.WrongPhase);
  });
});

describe("starting", () => {
  it("is refused to a non-host", () => {
    const { lobby, guest } = twoHumans();
    expect(reason(lobby.do({ type: ClientMessageType.StartMatch }, guest))).toBe(ErrorReason.NotHost);
    expect(lobby.state.phase).toBe(LobbyPhase.Open);
  });

  it("is refused with one human, with a reason", () => {
    const lobby = new Harness();
    const host = lobby.join("Solo");
    lobby.seat(host, L0);
    lobby.do({ type: ClientMessageType.AddAi, seat: R0 }, host);
    const result = lobby.do({ type: ClientMessageType.StartMatch }, host);
    expect(reason(result)).toBe(ErrorReason.NotEnoughHumans);
    expect(result.start).toBeUndefined();
    expect(lobby.state.phase).toBe(LobbyPhase.Open);
  });

  it("does not count a person who has no Seat", () => {
    const lobby = new Harness();
    const host = lobby.join("Host");
    lobby.join("Watcher");
    lobby.seat(host, L0);
    expect(reason(lobby.do({ type: ClientMessageType.StartMatch }, host))).toBe(ErrorReason.NotEnoughHumans);
  });

  it("starts with 2 humans and 1 AI against 3 AI, and every unfilled Seat is the AI's", () => {
    const lobby = new Harness();
    const host = lobby.join("Host");
    const guest = lobby.join("Guest");
    lobby.seat(host, L0);
    lobby.seat(guest, L1);
    lobby.sign(guest);
    lobby.do({ type: ClientMessageType.AddAi, seat: seatId(SquadId.Left, 2) }, host);
    for (const index of [0, 1, 2] as const) lobby.do({ type: ClientMessageType.AddAi, seat: seatId(SquadId.Right, index) }, host);
    const started = lobby.begin(host, { [host]: HeroClass.Bruiser, [guest]: HeroClass.Assassin });
    expect(lobby.state.phase).toBe(LobbyPhase.Playing);
    expect(started.start).toEqual({
      seed: 42,
      seats: {
        [L0]: { kind: "human", heroClass: HeroClass.Bruiser, token: host },
        [L1]: { kind: "human", heroClass: HeroClass.Assassin, token: guest },
        [seatId(SquadId.Left, 2)]: { kind: "ai" },
        [seatId(SquadId.Right, 0)]: { kind: "ai" },
        [seatId(SquadId.Right, 1)]: { kind: "ai" },
        [seatId(SquadId.Right, 2)]: { kind: "ai" },
      },
    });
  });

  it("makes unfilled Seats the AI's even when the host added no AI", () => {
    const { lobby, host } = twoHumans();
    const started = lobby.begin(host);
    expect(Object.values(started.start!.seats).filter((seat) => seat.kind === "ai")).toHaveLength(4);
  });

  it("refuses to start twice and refuses new people and Seat changes while playing", () => {
    const { lobby, host, guest } = twoHumans();
    lobby.begin(host);
    expect(reason(lobby.do({ type: ClientMessageType.StartMatch }, host))).toBe(ErrorReason.WrongPhase);
    expect(reason(lobby.do({ type: ClientMessageType.Join, name: "Late" }))).toBe(ErrorReason.WrongPhase);
    expect(reason(lobby.seat(guest, seatId(SquadId.Right, 1)))).toBe(ErrorReason.WrongPhase);
  });

  it("lets a person of the match return by token while it plays", () => {
    const { lobby, host, guest } = twoHumans();
    lobby.begin(host);
    lobby.disconnect(guest);
    const back = lobby.do({ type: ClientMessageType.Join, name: "x", seatToken: guest });
    expect(back.reply[0]).toMatchObject({ type: ServerMessageType.Joined, seat: R0 });
  });
});

describe("rematch", () => {
  it("opens the Lobby again with the same Seats, drops absent humans, and lets the host start the next match", () => {
    const lobby = new Harness();
    const host = lobby.join("Host");
    const guest = lobby.join("Guest");
    const gone = lobby.join("Gone");
    lobby.seat(host, L0);
    lobby.seat(guest, R0);
    lobby.seat(gone, L1);
    lobby.sign(guest);
    lobby.sign(gone);
    lobby.begin(host);
    lobby.disconnect(gone);
    expect(reason(lobby.do({ type: ClientMessageType.PlayAgain }, host))).toBe(ErrorReason.WrongPhase);

    lobby.state = applyLobbyEvent(lobby.state, { kind: "matchFinished" }, env()).state;
    expect(lobby.state.phase).toBe(LobbyPhase.Finished);
    expect(reason(lobby.do({ type: ClientMessageType.PlayAgain }, guest))).toBe(ErrorReason.NotHost);
    lobby.do({ type: ClientMessageType.PlayAgain }, host);

    expect(lobby.state.phase).toBe(LobbyPhase.Open);
    expect(kindOf(lobby.state, L0)).toBe(LobbySeatKind.Human);
    expect(kindOf(lobby.state, R0)).toBe(LobbySeatKind.Human);
    expect(kindOf(lobby.state, L1)).toBe(LobbySeatKind.Empty);
    // The signatures are gone with the match: the guest signs again before the next start.
    expect(reason(lobby.do({ type: ClientMessageType.StartMatch }, host))).toBe(ErrorReason.NotReady);
    lobby.sign(guest);
    expect(lobby.begin(host).start).toBeDefined();
  });
});

describe("idle deletion", () => {
  it("deletes a Lobby with no connected human after 10 minutes, not before", () => {
    const { lobby, host, guest } = twoHumans();
    lobby.disconnect(host, T0 + 1000);
    expect(lobbyDeadline(lobby.state)).toBeUndefined();
    lobby.disconnect(guest, T0 + 2000);
    expect(lobbyDeadline(lobby.state)).toBe(T0 + 2000 + EMPTY_LOBBY_MS);
    expect(applyLobbyEvent(lobby.state, { kind: "alarm" }, env(T0 + 2000 + EMPTY_LOBBY_MS - 1)).expired).toBeUndefined();
    expect(applyLobbyEvent(lobby.state, { kind: "alarm" }, env(T0 + 2000 + EMPTY_LOBBY_MS)).expired).toBe(true);
  });

  it("counts from creation for a Lobby nobody ever joined, and stops counting when somebody returns", () => {
    const state = createLobby("ABC234", T0);
    expect(lobbyDeadline(state)).toBe(T0 + EMPTY_LOBBY_MS);
    const lobby = new Harness();
    lobby.join("A", T0 + 5000);
    expect(lobbyDeadline(lobby.state)).toBeUndefined();
  });

  it("deletes a finished Lobby nobody touches after 24 hours, and a message postpones it", () => {
    const { lobby, host } = twoHumans();
    lobby.begin(host);
    lobby.state = applyLobbyEvent(lobby.state, { kind: "matchFinished" }, env(T0 + 100)).state;
    expect(lobbyDeadline(lobby.state)).toBe(T0 + 100 + FINISHED_LOBBY_MS);
    expect(applyLobbyEvent(lobby.state, { kind: "alarm" }, env(T0 + 100 + FINISHED_LOBBY_MS)).expired).toBe(true);
    lobby.do({ type: ClientMessageType.Leave }, host, T0 + 5000);
    expect(lobbyDeadline(lobby.state)).toBe(T0 + 5000 + FINISHED_LOBBY_MS);
  });
});

describe("rate limit", () => {
  it("allows a burst, then refuses, then refills over time", () => {
    let bucket = newBucket(0);
    for (let index = 0; index < RATE_BURST; index += 1) {
      const taken = takeMessage(bucket, 0);
      expect(taken.allowed).toBe(true);
      bucket = taken.bucket;
    }
    expect(takeMessage(bucket, 0).allowed).toBe(false);
    expect(takeMessage(bucket, 1000).allowed).toBe(true);
  });
});

describe("a Lobby made by Matchmaking", () => {
  const made = (): { lobby: Harness; a: string; b: string } => {
    const lobby = new Harness();
    lobby.state = createMatchmadeLobby(
      "ABC234",
      T0,
      [
        { token: "a".repeat(32), name: "Ada", seat: L0 },
        { token: "b".repeat(32), name: "Bo", seat: R0 },
      ],
      "a".repeat(32),
    );
    return { lobby, a: "a".repeat(32), b: "b".repeat(32) };
  };
  const arrive = (lobby: Harness, token: string, now = T0) => lobby.do({ type: ClientMessageType.Join, name: "x", seatToken: token }, undefined, now);

  it("opens with the humans on their Seats, the AI on the rest and the chosen human as host", () => {
    const { lobby } = made();
    expect(lobby.state.phase).toBe(LobbyPhase.Open);
    expect(kindOf(lobby.state, L0)).toBe(LobbySeatKind.Human);
    expect(kindOf(lobby.state, R0)).toBe(LobbySeatKind.Human);
    expect(kindOf(lobby.state, L1)).toBe(LobbySeatKind.Ai);
    const message = lobbyMessage(lobby.state) as Extract<ServerMessage, { type: "lobby" }>;
    expect(message.matchmade).toBe(true);
    expect(message.hostSeat).toBe(L0);
  });

  it("lets a human return with the Seat Token they were given", () => {
    const { lobby, a } = made();
    const back = arrive(lobby, a);
    expect(back.reply).toEqual([{ type: ServerMessageType.Joined, lobbyId: "ABC234", seatToken: a, seat: L0 }]);
  });

  it("keeps the chosen host when somebody else arrives first, and starts like any Lobby: the host after everyone else signed", () => {
    const { lobby, a, b } = made();
    arrive(lobby, b);
    expect(lobby.last.outputs.length).toBeGreaterThan(0);
    arrive(lobby, a, T0 + 1000);
    expect((lobbyMessage(lobby.state) as Extract<ServerMessage, { type: "lobby" }>).hostSeat).toBe(L0);
    expect(reason(lobby.do({ type: ClientMessageType.StartMatch }, a))).toBe(ErrorReason.NotReady);
    lobby.sign(b);
    expect(lobby.begin(a).start).toBeDefined();
    expect(Object.values(lobby.last.start!.seats).filter((seat) => seat.kind === "ai")).toHaveLength(4);
  });

  it("gives the host the host's controls and the others none", () => {
    const { lobby, a, b } = made();
    arrive(lobby, a);
    arrive(lobby, b);
    expect(reason(lobby.do({ type: ClientMessageType.StartMatch }, b))).toBe(ErrorReason.NotHost);
    expect(reason(lobby.do({ type: ClientMessageType.MoveSeat, from: L0, to: L1 }, b))).toBe(ErrorReason.NotHost);
    expect(reason(lobby.do({ type: ClientMessageType.AddAi, seat: L1 }, a))).not.toBe(ErrorReason.NotHost);
  });

  it("hands the host over to the first human who is there when the chosen one has not come in time", () => {
    const { lobby, b } = made();
    arrive(lobby, b, T0 + HOST_ARRIVAL_MS + 1);
    expect((lobbyMessage(lobby.state) as Extract<ServerMessage, { type: "lobby" }>).hostSeat).toBe(R0);
  });
});

describe("the Hero Select", () => {
  /** Two humans (host first) have taken the contract: the Lobby is in the Hero Select. */
  function heroSelect() {
    const { lobby, host, guest } = twoHumans();
    expect(reason(lobby.do({ type: ClientMessageType.StartMatch }, host))).toBeUndefined();
    return { lobby, host, guest };
  }

  it("opens when the host takes the contract; nobody has chosen a class or signed", () => {
    const { lobby } = heroSelect();
    expect(lobby.state.phase).toBe(LobbyPhase.HeroSelect);
    expect(seatsOf(lobby.state).filter((seat) => seat.kind === LobbySeatKind.Human)).toEqual([
      expect.not.objectContaining({ heroClass: expect.anything() }),
      expect.not.objectContaining({ heroClass: expect.anything() }),
    ]);
    expect(lobby.state.members.every((member) => member.ready === false)).toBe(true);
  });

  it("shows every human's class to everybody once chosen", () => {
    const { lobby, host, guest } = heroSelect();
    lobby.pick(guest, HeroClass.Assassin);
    expect(seatsOf(lobby.state).find((seat) => seat.seat === R0)).toMatchObject({ heroClass: HeroClass.Assassin, ready: false });
    expect(seatsOf(lobby.state).find((seat) => seat.seat === L0)).not.toHaveProperty("heroClass");
    expect(lobby.last.outputs.map((output) => output.token).sort()).toEqual([host, guest].sort());
  });

  it("shows a human the classes of their own Squad only: the other Squad's choice stays hidden until the match", () => {
    const lobby = new Harness();
    const host = lobby.join("Host");
    const mate = lobby.join("Mate");
    const enemy = lobby.join("Enemy");
    lobby.seat(host, L0);
    lobby.seat(mate, L1);
    lobby.seat(enemy, R0);
    lobby.sign(mate);
    lobby.sign(enemy);
    lobby.do({ type: ClientMessageType.StartMatch }, host);
    lobby.pick(mate, HeroClass.Controller);
    lobby.pick(enemy, HeroClass.Assassin);
    const seenBy = (token: string) => {
      const message = lobby.last.outputs.find((output) => output.token === token)!.message as Extract<ServerMessage, { type: "lobby" }>;
      return message.seats.filter((seat): seat is Extract<LobbySeat, { kind: "human" }> => seat.kind === LobbySeatKind.Human);
    };
    expect(seenBy(host).map((seat) => [seat.seat, seat.heroClass])).toEqual([[L0, undefined], [L1, HeroClass.Controller], [R0, undefined]]);
    expect(seenBy(enemy).map((seat) => [seat.seat, seat.heroClass])).toEqual([[L0, undefined], [L1, undefined], [R0, HeroClass.Assassin]]);
  });

  it("refuses NEXT before a class is chosen", () => {
    const { lobby, host } = heroSelect();
    expect(reason(lobby.sign(host))).toBe(ErrorReason.NotReady);
  });

  it("takes the signature back when the class changes, but not when the same class is chosen again", () => {
    const { lobby, host, guest } = heroSelect();
    lobby.pick(host, HeroClass.Bruiser);
    lobby.sign(host);
    lobby.pick(host, HeroClass.Bruiser);
    expect(lobby.state.members.find((member) => member.token === host)?.ready).toBe(true);
    lobby.pick(host, HeroClass.Controller);
    expect(lobby.state.members.find((member) => member.token === host)).toMatchObject({ ready: false, heroClass: HeroClass.Controller });
    expect(lobby.state.phase).toBe(LobbyPhase.HeroSelect);
    expect(guest).toBeDefined();
  });

  it("allows signing off again", () => {
    const { lobby, host } = heroSelect();
    lobby.pick(host);
    lobby.sign(host);
    lobby.sign(host, false);
    expect(lobby.state.members.find((member) => member.token === host)?.ready).toBe(false);
  });

  it("starts the match when every human, the host too, has chosen and pressed NEXT; the AI takes the rest", () => {
    const { lobby, host, guest } = heroSelect();
    lobby.pick(guest, HeroClass.Assassin);
    lobby.sign(guest);
    expect(lobby.last.start).toBeUndefined();
    lobby.pick(host, HeroClass.Controller);
    const started = lobby.sign(host);
    expect(lobby.state.phase).toBe(LobbyPhase.Playing);
    expect(started.start?.seats[L0]).toEqual({ kind: "human", heroClass: HeroClass.Controller, token: host });
    expect(started.start?.seats[R0]).toEqual({ kind: "human", heroClass: HeroClass.Assassin, token: guest });
    expect(Object.values(started.start!.seats).filter((seat) => seat.kind === "ai")).toHaveLength(4);
  });

  it("lets two humans of a Squad choose the same class", () => {
    const lobby = new Harness();
    const host = lobby.join("Host");
    const mate = lobby.join("Mate");
    lobby.seat(host, L0);
    lobby.seat(mate, L1);
    lobby.sign(mate);
    const started = lobby.begin(host, { [host]: HeroClass.Bruiser, [mate]: HeroClass.Bruiser });
    expect(started.start?.seats[L0]).toMatchObject({ heroClass: HeroClass.Bruiser });
    expect(started.start?.seats[L1]).toMatchObject({ heroClass: HeroClass.Bruiser });
  });

  it("refuses choosing a class outside the Hero Select", () => {
    const { lobby, host } = twoHumans();
    expect(reason(lobby.pick(host))).toBe(ErrorReason.WrongPhase);
  });

  it("refuses Seat changes, AI changes and a second start while the Heroes are chosen", () => {
    const { lobby, host, guest } = heroSelect();
    expect(reason(lobby.seat(guest, L1))).toBe(ErrorReason.WrongPhase);
    expect(reason(lobby.do({ type: ClientMessageType.AddAi, seat: L1 }, host))).toBe(ErrorReason.WrongPhase);
    expect(reason(lobby.do({ type: ClientMessageType.StartMatch }, host))).toBe(ErrorReason.WrongPhase);
  });

  it("sends everybody back to the open Lobby, signatures and classes cleared, when a human leaves", () => {
    const { lobby, host, guest } = heroSelect();
    lobby.pick(host);
    lobby.sign(host);
    lobby.do({ type: ClientMessageType.Leave }, guest);
    expect(lobby.state.phase).toBe(LobbyPhase.Open);
    expect(lobby.state.members).toHaveLength(1);
    expect(lobby.state.members[0]).toMatchObject({ ready: false });
    expect(lobby.state.members[0]).not.toHaveProperty("heroClass");
  });

  it("keeps a human who only lost the connection, who returns to the same choice", () => {
    const { lobby, host, guest } = heroSelect();
    lobby.pick(guest, HeroClass.Controller);
    lobby.disconnect(guest);
    lobby.do({ type: ClientMessageType.Join, name: "-", seatToken: guest }, guest);
    expect(lobby.state.members.find((member) => member.token === guest)).toMatchObject({ heroClass: HeroClass.Controller, connected: true });
    expect(lobby.state.phase).toBe(LobbyPhase.HeroSelect);
    expect(host).toBeDefined();
  });
});
