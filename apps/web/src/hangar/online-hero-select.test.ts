import { HeroClass } from "game-core";
import { LobbyPhase, LobbySeatKind, type LobbySeat } from "protocol";
import { describe, expect, it } from "vitest";
import { ONLINE_SELECT_TEXT, onlineSelectView } from "./online-hero-select";
import { ConnectionState, type RemoteHostSnapshot } from "../match/remote-host";

const human = (seat: LobbySeat["seat"], name: string, heroClass: HeroClass | undefined, ready = false): LobbySeat => ({ seat, kind: LobbySeatKind.Human, name, ...(heroClass ? { heroClass } : {}), connected: true, ready });
const snapshot = (seats: LobbySeat[], over: Partial<RemoteHostSnapshot> = {}): RemoteHostSnapshot => ({
  connection: ConnectionState.Connected,
  seat: "left-0",
  lobby: { phase: LobbyPhase.HeroSelect, seats },
  seatStates: [],
  events: [],
  queueAlone: false,
  ...over,
});

describe("the online Hero Select view", () => {
  it("asks for a choice first, then for the signature, then says whom the match waits for", () => {
    const enemy = human("right-0", "Cy", undefined);
    expect(onlineSelectView(snapshot([human("left-0", "Ada", undefined), enemy])).status).toBe(ONLINE_SELECT_TEXT.choose);
    expect(onlineSelectView(snapshot([human("left-0", "Ada", HeroClass.Bruiser), enemy])).status).toBe(ONLINE_SELECT_TEXT.sign);
    const signed = onlineSelectView(snapshot([human("left-0", "Ada", HeroClass.Bruiser, true), enemy]));
    expect(signed.status).toBe("WAITING FOR 1 PILOT TO DEPLOY");
    expect(signed.signed).toBe(true);
    expect(onlineSelectView(snapshot([human("left-0", "Ada", HeroClass.Bruiser, true), human("left-1", "Bo", undefined), enemy])).status).toContain("2 PILOTS TO DEPLOY");
  });

  it("ends when the match starts, when a pilot left, or when the line is gone", () => {
    const seats = [human("left-0", "Ada", HeroClass.Bruiser, true)];
    expect(onlineSelectView(snapshot(seats)).end).toBeUndefined();
    expect(onlineSelectView(snapshot(seats, { lobby: { phase: LobbyPhase.Playing, seats } })).end).toBe("started");
    expect(onlineSelectView(snapshot(seats, { lobby: { phase: LobbyPhase.Open, seats } })).end).toBe("aborted");
    expect(onlineSelectView(snapshot(seats, { connection: ConnectionState.Closed })).end).toBe("lost");
  });
});
