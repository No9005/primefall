import { seatId, SquadId } from "game-core";
import { ClientMessageType, ErrorReason, LobbyPhase, LobbySeatKind, type LobbySeat } from "protocol";
import { describe, expect, it, vi } from "vitest";
import {
  assignedLines,
  CLIENT_COMPANIES,
  clientsFor,
  awaitingSignatures,
  countdownText,
  hostCanTake,
  lobbyIdFromInput,
  operatorName,
  SkippableTimers,
  pips,
  refusalText,
  seatForNewAi,
  seatRowsOf,
  serverStep,
  soloRows,
  spinnerText,
  squadColumns,
  statusText,
  stepMs,
  tapSeat,
  terminalAnimated,
  terminalShows,
} from "./contract-terminal";
import { ConnectionState } from "../match/remote-host";

const L0 = seatId(SquadId.Left, 0);
const L1 = seatId(SquadId.Left, 1);
const L2 = seatId(SquadId.Left, 2);
const R0 = seatId(SquadId.Right, 0);
const R1 = seatId(SquadId.Right, 1);
const R2 = seatId(SquadId.Right, 2);

const human = (seat: typeof L0, name: string, ready = false): LobbySeat => ({ seat, kind: LobbySeatKind.Human, name, connected: true, ready });
const ai = (seat: typeof L0): LobbySeat => ({ seat, kind: LobbySeatKind.Ai });
const empty = (seat: typeof L0): LobbySeat => ({ seat, kind: LobbySeatKind.Empty });

/** A host on L0, a guest on L1 (not signed), the AI on R0, the rest open. */
const lobby = (guestReady = false) => ({
  hostSeat: L0,
  seats: [human(L0, "Mia"), human(L1, "Dex", guestReady), empty(L2), ai(R0), empty(R1), empty(R2)],
});

describe("when the terminal shows", () => {
  const params = (query: string) => new URLSearchParams(query);
  it("opens for a player and skips for a browser a test drives, unless asked", () => {
    expect(terminalShows({ parameters: params(""), automated: false })).toBe(true);
    expect(terminalShows({ parameters: params(""), automated: true })).toBe(false);
    expect(terminalShows({ parameters: params("terminal=on"), automated: true })).toBe(true);
  });
  it("is skipped by a start parameter that names the Hero", () => {
    expect(terminalShows({ parameters: params("hero=controller&terminal=on"), automated: false })).toBe(false);
  });
  it("runs every step at once without animation", () => {
    const none = new URLSearchParams();
    expect(terminalAnimated(true, false, none)).toBe(false);
    expect(terminalAnimated(false, true, none)).toBe(false);
    expect(terminalAnimated(false, false, none)).toBe(true);
    expect(terminalAnimated(false, true, new URLSearchParams("terminal=animated"))).toBe(true);
    expect(stepMs(false, 600)).toBe(0);
    expect(stepMs(true, 600)).toBe(600);
  });
});

describe("the name and the invite", () => {
  it("takes what the server takes", () => {
    expect(operatorName("  R.  Vega ")).toBe("R. Vega");
    expect(operatorName("")).toBeUndefined();
    expect(operatorName("<script>")).toBeUndefined();
  });
  it("finds the Lobby id in a link, a path or a bare code", () => {
    expect(lobbyIdFromInput("https://primefall.app/?lobby=k7qx2m")).toBe("K7QX2M");
    expect(lobbyIdFromInput("https://primefall.app/l/K7QX2M")).toBe("K7QX2M");
    expect(lobbyIdFromInput(" k7qx2m ")).toBe("K7QX2M");
    expect(lobbyIdFromInput("K7QX")).toBeUndefined();
    expect(lobbyIdFromInput("")).toBeUndefined();
  });
  it("names every refusal the player can meet", () => {
    expect(refusalText(ErrorReason.LobbyFull)).toContain("LOBBY FULL");
    expect(refusalText(ErrorReason.LobbyNotFound)).toContain("UNKNOWN LOBBY");
    expect(refusalText(ErrorReason.WrongPhase)).toContain("EXPIRED");
    expect(refusalText(ErrorReason.InvalidName)).toContain("ID REJECTED");
  });
});

describe("the Lobby as one human sees it", () => {
  it("marks the own Seat and the host, and counts the Seats per Squad", () => {
    const rows = seatRowsOf(lobby(), L1);
    expect(rows.find((row) => row.seat === L1)?.own).toBe(true);
    expect(rows.find((row) => row.seat === L0)?.host).toBe(true);
    const [a, b] = squadColumns(rows, [CLIENT_COMPANIES[0]!, CLIENT_COMPANIES[1]!]);
    expect([a?.filled, b?.filled]).toEqual([2, 1]);
    expect(a?.title).toBe("TSUKUYOMI H.I. · SQUAD A");
    expect(b?.title).toBe("LIBERTY CORP. · SQUAD B");
  });
  it("counts the signatures that are missing, and the host never has to sign", () => {
    expect(awaitingSignatures(seatRowsOf(lobby(false), L0))).toBe(1);
    expect(awaitingSignatures(seatRowsOf(lobby(true), L0))).toBe(0);
  });
  it("lets the host take the contract only when everyone signed and two humans are in", () => {
    expect(hostCanTake(seatRowsOf(lobby(false), L0))).toBe(false);
    expect(hostCanTake(seatRowsOf(lobby(true), L0))).toBe(true);
    expect(hostCanTake(seatRowsOf({ hostSeat: L0, seats: [human(L0, "Mia"), ...[L1, L2, R0, R1, R2].map(empty)] }, L0))).toBe(false);
  });
  it("words the status for the host and for a guest", () => {
    const rows = seatRowsOf(lobby(false), L1);
    expect(statusText(lobby(false), rows, true)).toBe("Awaiting 1 signature");
    expect(statusText(lobby(true), seatRowsOf(lobby(true), L0), true)).toBe("Take contract ▸");
    expect(statusText(lobby(true), seatRowsOf(lobby(true), L1), false)).toBe("Awaiting host …");
  });
  it("puts a new AI into the smaller Squad", () => {
    expect(seatForNewAi(seatRowsOf(lobby(), L0))).toBe(R1);
  });
});

describe("a tap on a Seat", () => {
  const rows = seatRowsOf(lobby(), L1);
  it("moves a guest to an open Seat with one tap", () => {
    expect(tapSeat(rows, undefined, R1, false)).toEqual({ send: { type: ClientMessageType.MoveSeat, from: L1, to: R1 } });
  });
  it("lets a guest select only their own Seat, and the host select any signatory", () => {
    expect(tapSeat(rows, undefined, L0, false)).toEqual({});
    expect(tapSeat(rows, undefined, L1, false)).toEqual({ select: L1 });
    expect(tapSeat(seatRowsOf(lobby(), L0), undefined, L1, true)).toEqual({ select: L1 });
    expect(tapSeat(seatRowsOf(lobby(), L0), undefined, R0, true)).toEqual({ select: R0 });
  });
  it("moves or swaps the selected Seat onto the tapped one, and a second tap on it lets go", () => {
    const host = seatRowsOf(lobby(), L0);
    expect(tapSeat(host, L1, R0, true)).toEqual({ select: undefined, send: { type: ClientMessageType.MoveSeat, from: L1, to: R0 } });
    expect(tapSeat(host, L1, L1, true)).toEqual({ select: undefined });
  });
});

describe("the wait window and the assigned lines", () => {
  it("shows the time as mm:ss, rounded up", () => {
    expect(countdownText(20_000)).toBe("00:20");
    expect(countdownText(19_001)).toBe("00:20");
    expect(countdownText(0)).toBe("00:00");
    expect(countdownText(-5)).toBe("00:00");
  });
  it("lights as many pips as humans were found", () => {
    expect(pips(2).filter(Boolean)).toHaveLength(2);
    expect(pips(2)).toHaveLength(6);
  });
  it("moves the spinner twice a second", () => {
    expect(spinnerText(0)).toBe("[▯▯▯▯▯▯]");
    expect(spinnerText(1000)).toBe("[▮▮▯▯▯▯]");
  });
  it("does not throw when the server's clock is ahead of the browser's (negative elapsed time)", () => {
    // The wait window ends at the server's time: with a clock that runs ahead, more than the whole window is left and the elapsed time is negative.
    expect(spinnerText(-100)).toBe("[▯▯▯▯▯▯]");
    expect(spinnerText(-60_000)).toBe("[▯▯▯▯▯▯]");
  });
  it("lists the signed Seats of both Squads and the AI", () => {
    expect(assignedLines(soloRows(), [CLIENT_COMPANIES[0]!, CLIENT_COMPANIES[1]!])).toEqual(["> TSUKUYOMI HEAVY INDUSTRIES ... 3/3 SEATS SIGNED", "> LIBERTY GUARD CORP. ... 3/3 SEATS SIGNED", "> AUTOMATED PERSONNEL ... 5", "> TRANSMITTING TO ORBIT ..."]);
  });
});

describe("what the server's answers do to the screen", () => {
  const base = { connection: ConnectionState.Connected, queueAlone: false };
  it("sends a refused join back to the link field with the reason", () => {
    expect(serverStep("join", { ...base, error: ErrorReason.LobbyFull }, false)).toEqual({ step: "refused", message: refusalText(ErrorReason.LobbyFull) });
  });
  it("shows the link failure when the line closes before anything arrived, but not after a Lobby, a match or an empty wait window", () => {
    const closed = { ...base, connection: ConnectionState.Closed };
    expect(serverStep("queue", closed, false)).toEqual({ step: "failure" });
    expect(serverStep("queue", { ...closed, queueAlone: true }, false)).toBeUndefined();
    expect(serverStep("queue", { ...closed, matched: { lobbyId: "K7QX2M" } }, false)).toEqual({ step: "matched", lobbyId: "K7QX2M" });
  });
  it("sends a human the host put out back to the menu, even though the line closes behind the message", () => {
    expect(serverStep("lobby", { ...base, connection: ConnectionState.Closed, kicked: true }, false)).toEqual({ step: "kicked" });
  });
  it("opens the Lobby that Matchmaking made once, and takes the contract when the match runs", () => {
    expect(serverStep("queue", { ...base, matched: { lobbyId: "K7QX2M" } }, true)).toBeUndefined();
    expect(serverStep("join", { ...base, lobby: { phase: LobbyPhase.Open } }, false)).toEqual({ step: "lobby" });
    expect(serverStep("lobby", { ...base, lobby: { phase: LobbyPhase.Open } }, false)).toBeUndefined();
    expect(serverStep("lobby", { ...base, lobby: { phase: LobbyPhase.HeroSelect } }, false)).toEqual({ step: "take" });
  });
});

describe("the clients of a contract", () => {
  it("are two different companies, and the same two for the same Lobby id", () => {
    for (const seed of ["K7QX2M", "ABC234", "", "1733500000000", "ZZZZZZ", "A"]) {
      const [a, b] = clientsFor(seed);
      expect(a.full).not.toBe(b.full);
      expect(CLIENT_COMPANIES).toContain(a);
      expect(CLIENT_COMPANIES).toContain(b);
      expect(clientsFor(seed)).toEqual([a, b]);
    }
  });
  it("fit a column header", () => {
    for (const company of CLIENT_COMPANIES) expect(company.short.length).toBeLessThanOrEqual(14);
  });
  it("vary between Lobbies", () => {
    const seen = new Set(["K7QX2M", "ABC234", "XYZ789", "MNP456", "QRS345", "TUV678"].map((id) => clientsFor(id).map((client) => client.short).join("|")));
    expect(seen.size).toBeGreaterThan(2);
  });
});

describe("SkippableTimers", () => {
  it("runs the steps in their time, and a skip runs what is left at once, in the order they were due", () => {
    vi.useFakeTimers();
    const ran: string[] = [];
    const timers = new SkippableTimers();
    timers.later(() => ran.push("late"), 900);
    timers.later(() => ran.push("early"), 100);
    vi.advanceTimersByTime(100);
    expect(ran).toEqual(["early"]);
    timers.skip();
    expect(ran).toEqual(["early", "late"]);
    vi.advanceTimersByTime(5000);
    expect(ran).toEqual(["early", "late"]);
    vi.useRealTimers();
  });

  it("also runs the steps that a skipped step schedules, but not those it clears", () => {
    vi.useFakeTimers();
    const ran: string[] = [];
    const timers = new SkippableTimers();
    timers.later(() => {
      ran.push("off");
      timers.later(() => ran.push("sunk"), 500);
    }, 1500);
    timers.later(() => ran.push("other"), 3000);
    timers.skip();
    expect(ran).toEqual(["off", "sunk", "other"]);
    timers.later(() => ran.push("cleared"), 10);
    timers.clear();
    timers.skip();
    vi.advanceTimersByTime(100);
    expect(ran).not.toContain("cleared");
    vi.useRealTimers();
  });
});
