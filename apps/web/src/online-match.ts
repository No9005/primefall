import { type HeroPlan, type SeatId, type SeatView, type SquadPlan } from "game-core";
import type { LocalSeatMatch, SeatRoundResult } from "game-core/local-host";
import { ClientMessageType } from "protocol";
import { ConnectionState, type RemoteHost, type RemoteHostSnapshot } from "./remote-host";

// An online match for the planning and resolution screens (issue #562): the same four calls as the offline match, answered by the server over the
// remote host. The server owns the planning timer and the other humans' plans; this only hands in the own plan and waits for the Resolution.

/** What the match screens need of a match. Only an offline match can be saved as text. */
export type PlayableMatch = Omit<LocalSeatMatch, "snapshot"> & { snapshot?: () => string };

export const isSavable = (match: PlayableMatch): match is LocalSeatMatch => match.snapshot !== undefined;

/** Waits until `pick` finds something in the snapshot; fails when the line closes first. */
function until<T>(host: RemoteHost, pick: (snapshot: RemoteHostSnapshot) => T | undefined): Promise<T> {
  return new Promise((resolve, reject) => {
    const check = (snapshot: RemoteHostSnapshot): boolean => {
      const found = pick(snapshot);
      if (found !== undefined) resolve(found);
      else if (snapshot.connection === ConnectionState.Closed) reject(new Error("The connection to the match is closed."));
      return found !== undefined || snapshot.connection === ConnectionState.Closed;
    };
    if (check(host.snapshot())) return;
    const stop = host.subscribe((snapshot) => check(snapshot) && stop());
  });
}

export function createOnlineSeatMatch(host: RemoteHost, seat: SeatId): PlayableMatch {
  /** The Round of the view last given to the screens: the plan handed in now is for this Round, and the answer is the first view after it. */
  let shown = 0;
  const currentView = async (): Promise<SeatView> => {
    const view = await until(host, (snapshot) => snapshot.view);
    shown = view.round;
    return view;
  };
  return {
    // The seed never leaves the server; the screens only print it for bug reports.
    seed: 0,
    seat,
    getSeatView: currentView,
    // The allies are humans or the AI on the server; their plans are not shown before the Resolution.
    async getAllyPlan(): Promise<SquadPlan> {
      const view = await until(host, (snapshot) => snapshot.view);
      return { squad: view.squad, heroes: [] };
    },
    async submitPlan(plan: HeroPlan): Promise<SeatRoundResult> {
      const round = shown;
      host.send({ type: ClientMessageType.SubmitPlan, round, plan });
      host.send({ type: ClientMessageType.Commit, round });
      const view = await until(host, (snapshot) => (snapshot.view && (snapshot.view.round > round || snapshot.view.result !== undefined) ? snapshot.view : undefined));
      shown = view.round;
      // The events of the Resolution arrive just before the view that follows it.
      return { view, events: host.snapshot().events };
    },
  };
}
