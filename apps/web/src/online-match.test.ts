import type { SeatView } from "game-core";
import { ClientMessageType } from "protocol";
import { describe, expect, it } from "vitest";
import { createOnlineSeatMatch, isSavable } from "./online-match";
import { ConnectionState, type RemoteHost, type RemoteHostSnapshot } from "./remote-host";

const viewOf = (round: number, result?: object) => ({ seat: "left-0", squad: "left", round, ...(result ? { result } : {}) }) as unknown as SeatView;

/** A remote host that records what is sent; `push` plays a server message into the snapshot. */
function fakeHost(first?: SeatView) {
  let snapshot: RemoteHostSnapshot = { connection: ConnectionState.Connected, seatStates: [], events: [], queueAlone: false, ...(first ? { view: first } : {}) };
  const listeners = new Set<(value: RemoteHostSnapshot) => void>();
  const sent: unknown[] = [];
  const host = { snapshot: () => snapshot, subscribe: (listener: (value: RemoteHostSnapshot) => void) => (listeners.add(listener), () => listeners.delete(listener)), send: (message: unknown) => sent.push(message) };
  const push = (patch: Partial<RemoteHostSnapshot>) => {
    snapshot = { ...snapshot, ...patch };
    listeners.forEach((listener) => listener(snapshot));
  };
  return { host: host as unknown as RemoteHost, push, sent };
}

describe("the online match", () => {
  it("is not savable and gives the view of the Round once the server has sent it", async () => {
    const { host, push } = fakeHost();
    const match = createOnlineSeatMatch(host, "left-0");
    expect(isSavable(match)).toBe(false);
    const pending = match.getSeatView();
    push({ view: viewOf(1) });
    expect((await pending).round).toBe(1);
  });

  it("hands in the plan and the commit for the Round on screen, and answers with the next view and its events", async () => {
    const { host, push, sent } = fakeHost(viewOf(1));
    const match = createOnlineSeatMatch(host, "left-0");
    await match.getSeatView();
    const plan = { heroId: "h", queue: [], pitched: [] };
    const result = match.submitPlan(plan);
    expect(sent).toEqual([
      { type: ClientMessageType.SubmitPlan, round: 1, plan },
      { type: ClientMessageType.Commit, round: 1 },
    ]);
    push({ events: [{ kind: "x" } as never] });
    push({ view: viewOf(2) });
    expect(await result).toMatchObject({ view: { round: 2 }, events: [{ kind: "x" }] });
  });

  it("answers with the final view of a match that ended in the Round", async () => {
    const { host, push } = fakeHost(viewOf(5));
    const match = createOnlineSeatMatch(host, "left-0");
    await match.getSeatView();
    const result = match.submitPlan({ heroId: "h", queue: [], pitched: [] });
    push({ view: viewOf(5, { winner: "left" }) });
    expect((await result).view.result).toBeDefined();
  });

  it("fails when the line closes while it waits, and has no ally plans to show", async () => {
    const { host, push } = fakeHost(viewOf(1));
    const match = createOnlineSeatMatch(host, "left-0");
    expect(await match.getAllyPlan()).toEqual({ squad: "left", heroes: [] });
    await match.getSeatView();
    const result = match.submitPlan({ heroId: "h", queue: [], pitched: [] });
    push({ connection: ConnectionState.Closed });
    await expect(result).rejects.toThrow();
  });
});
