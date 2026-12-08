import type { SeatView } from "game-core";
import { describe, expect, it } from "vitest";

import { BACK_ONLINE_MS, CommitFace, commitFaceOf, ConnectionBarKind, connectionBarOf, type OnlineMatchUi, onlinePreviewOf, onlineUiOf, seatMarkerOf, seatMarkerWho, waitingCountText } from "./online-markers";
import { ConnectionState, type RemoteHostSnapshot } from "../match/remote-host";

const online = (patch: Partial<OnlineMatchUi> = {}): OnlineMatchUi => ({
  connection: ConnectionState.Connected,
  committed: false,
  commits: { committed: 2, total: 4 },
  seatMarkers: {},
  ...patch,
});

describe("the Commit button of an online match", () => {
  it("shows Commit until the own Seat has committed", () => {
    expect(commitFaceOf(online(), false)).toBe(CommitFace.Commit);
    expect(commitFaceOf(undefined, false)).toBe(CommitFace.Commit);
  });

  it("waits for the players after the Commit, and queues the Commit without a connection", () => {
    expect(commitFaceOf(online({ committed: true }), false)).toBe(CommitFace.Waiting);
    expect(commitFaceOf(online({ committed: true, connection: ConnectionState.Reconnecting }), false)).toBe(CommitFace.Queued);
  });

  it("leaves the labels of the Resolution alone", () => {
    expect(commitFaceOf(online({ committed: true }), true)).toBe(CommitFace.Commit);
  });

  it("counts committed human Seats of all human Seats", () => {
    expect(waitingCountText({ committed: 2, total: 4 })).toBe("2 / 4 committed");
  });
});

describe("Seat markers", () => {
  it("marks the Seat of the human at this screen as You, whatever the server says", () => {
    expect(seatMarkerOf("human", true, "Dan").kind).toBe("you");
  });

  it("takes the state of the Seat from the server and drops a name the AI cannot have", () => {
    expect(seatMarkerOf("takeover", false, "Mia")).toEqual({ kind: "takeover", name: "Mia" });
    expect(seatMarkerOf("ai", false, "Mia")).toEqual({ kind: "ai", name: undefined });
  });

  it("tells the name, and for a Takeover whom the AI plays for", () => {
    expect(seatMarkerWho({ kind: "human", name: "Jonas" })).toBe("Jonas");
    expect(seatMarkerWho({ kind: "disconnected", name: "Mia" })).toBe("Mia");
    expect(seatMarkerWho({ kind: "takeover", name: "Mia" })).toBe("AI plays for Mia");
    expect(seatMarkerWho({ kind: "ai" })).toBe("");
    expect(seatMarkerWho({ kind: "you", name: "Dan" })).toBe("");
  });
});

describe("the connection bar", () => {
  it("shows while the connection is down and for a moment once it is back", () => {
    expect(connectionBarOf(ConnectionState.Reconnecting, false)).toBe(ConnectionBarKind.Reconnecting);
    expect(connectionBarOf(ConnectionState.Closed, false)).toBe(ConnectionBarKind.Unreachable);
    expect(connectionBarOf(ConnectionState.Connected, true)).toBe(ConnectionBarKind.Back);
    expect(connectionBarOf(ConnectionState.Connected, false)).toBeUndefined();
    expect(connectionBarOf(ConnectionState.Connecting, false)).toBeUndefined();
    expect(BACK_ONLINE_MS).toBe(1500);
  });
});

describe("the preview of the screenshot tool", () => {
  const preview = (name: string) => onlinePreviewOf(new URLSearchParams({ online: name }));

  it("is absent without a known name", () => {
    expect(onlinePreviewOf(new URLSearchParams())).toBeUndefined();
    expect(preview("nonsense")).toBeUndefined();
  });

  it("stages the committed and the queued Commit", () => {
    expect(commitFaceOf(preview("waiting"), false)).toBe(CommitFace.Waiting);
    expect(commitFaceOf(preview("queued"), false)).toBe(CommitFace.Queued);
    expect(commitFaceOf(preview("reconnecting"), false)).toBe(CommitFace.Commit);
  });

  it("never carries anything about a plan", () => {
    expect(Object.keys(preview("seats")!).sort()).toEqual(["commits", "committed", "connection", "holdBackOnline", "onLeave", "seatMarkers"].sort());
  });
});

describe("the online state from the remote host", () => {
  /** Seat left-1 is the Seat of this screen; its allies are the Heroes of left-0 and left-2, the enemies are right-0 to right-2. */
  const view = {
    seat: "left-1",
    squad: "left",
    round: 3,
    ownHero: { id: "left-b" },
    allies: [{ id: "left-a" }, { id: "left-c" }],
    enemies: [{ id: "right-a" }, { id: "right-b" }, { id: "right-c" }],
  } as unknown as SeatView;
  const lobbySeats = [
    { seat: "left-0", kind: "human", name: "Mia", connected: true, ready: true },
    { seat: "left-1", kind: "human", name: "Dan", connected: true, ready: true },
    { seat: "left-2", kind: "ai" },
    { seat: "right-0", kind: "human", name: "Jonas", connected: true, ready: true },
    { seat: "right-1", kind: "human", name: "Lena", connected: true, ready: true },
    { seat: "right-2", kind: "ai" },
  ];
  const commitsOf = (round: number, committed: string[]) => ({
    round,
    seats: lobbySeats.map((entry) => ({ seat: entry.seat, kind: entry.kind, committed: entry.kind === "ai" || committed.includes(entry.seat) })),
  });
  const snapshot = (patch: Partial<RemoteHostSnapshot> = {}) =>
    ({ connection: ConnectionState.Connected, seatStates: [], events: [], queueAlone: false, lobby: { phase: "match", seats: lobbySeats }, ...patch }) as unknown as RemoteHostSnapshot;

  it("counts the committed human Seats of all human Seats, AI Seats not counted", () => {
    const ui = onlineUiOf(snapshot({ commits: commitsOf(3, ["left-0", "right-1"]) as never }), view);
    expect(ui.commits).toEqual({ committed: 2, total: 4 });
    expect(ui.committed).toBe(false);
  });

  it("knows when the own Seat has committed", () => {
    expect(onlineUiOf(snapshot({ commits: commitsOf(3, ["left-1"]) as never }), view).committed).toBe(true);
  });

  it("ignores the Commits of an earlier Round", () => {
    const ui = onlineUiOf(snapshot({ commits: commitsOf(2, ["left-1", "left-0"]) as never }), view);
    expect(ui.committed).toBe(false);
    expect(ui.commits).toEqual({ committed: 0, total: 0 });
  });

  it("does not wait for a Seat the AI plays (Takeover), and still waits for a disconnected human", () => {
    const states = [{ seat: "left-0", state: "takeover" }, { seat: "right-0", state: "disconnected" }] as never;
    const ui = onlineUiOf(snapshot({ commits: commitsOf(3, []) as never, seatStates: states }), view);
    expect(ui.commits.total).toBe(3);
  });

  it("puts each Seat's marker on its Hero: the own Hero, the allies in Seat order, the enemies by index", () => {
    const states = [{ seat: "left-0", state: "takeover" }, { seat: "right-1", state: "disconnected" }] as never;
    const { seatMarkers } = onlineUiOf(snapshot({ seatStates: states }), view);
    expect(seatMarkers["left-b"]).toEqual({ kind: "you", name: "Dan" });
    expect(seatMarkers["left-a"]).toEqual({ kind: "takeover", name: "Mia" });
    expect(seatMarkers["left-c"]).toEqual({ kind: "ai", name: undefined });
    expect(seatMarkers["right-a"]).toEqual({ kind: "human", name: "Jonas" });
    expect(seatMarkers["right-b"]).toEqual({ kind: "disconnected", name: "Lena" });
    expect(seatMarkers["right-c"]).toEqual({ kind: "ai", name: undefined });
  });

  it("passes on the connection and the server's deadline", () => {
    const ui = onlineUiOf(snapshot({ connection: ConnectionState.Reconnecting, deadline: 61_000 }), view);
    expect(ui).toMatchObject({ connection: ConnectionState.Reconnecting, deadline: 61_000 });
    expect(onlineUiOf(snapshot(), view)).not.toHaveProperty("deadline");
  });
});
