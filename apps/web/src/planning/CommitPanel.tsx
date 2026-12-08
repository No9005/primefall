// The commit panel of the planning screen: the Queue column and the Commit button, and the Commit itself (by the player or by the
// planning timer), which starts the playback of the Resolution.
import { HeroClass, type HeroPlan, MAX_QUEUE_LENGTH, type PlanIssue, PLANNING_TIMER_SECONDS, type QueuedAction, type SeatView } from "game-core";
import { type MutableRefObject, type ReactNode, useEffect, useRef, useState } from "react";
import { type PlaybackPorts, playResolution, type Resolution } from "./resolution-playback";
import type { SeatRoundResult } from "game-core/local-host";
import type { MatchView } from "../match/match-view";
import { KeyCap } from "../input-mode";
import { CommitFace, commitFaceLabel, commitFaceOf, type OnlineMatchUi, waitingCountText } from "./online-markers";
import { queueRowState, RESOLUTION_CALLOUT_MS, resolutionCommitLabel } from "./resolution-hud";
import type { Dispatch, PlanningState } from "./planning-state";
import type { PlanningDisplay } from "./planning-display";
import { queueRowLabel } from "./planning-selection";
import { HERO_NAMES } from "../hangar/hero-select";
import { useLatest } from "../use-latest";
import type { DeckAnimations } from "./PlanningPiles";

/**
 * Bottom right, above Commit: the Queue of the selected Hero, tick 1 on top. Each row shows the action, its target and why it is invalid.
 * @internal Exported for its test.
 */
export function QueueColumn({
  queue,
  heroClass,
  heroId,
  issues,
  disabled,
  resolutionTick,
  nameOf,
  missHints,
  onRemove }: {
  queue: readonly QueuedAction[];
  heroClass: HeroClass;
  heroId: string;
  issues: readonly PlanIssue[];
  disabled: boolean;
  /** Set during the Resolution (0 before the first Tick): the Queue is read-only and the row of the current Tick is lit. */
  resolutionTick: number | undefined;
  nameOf: (heroId: string) => string;
  /** Slot (0-based) and the "may miss" note of a planned Attack that cannot hit from the planned position: a hint, not an issue. */
  missHints: readonly (readonly [number, string])[];
  onRemove: (index: number) => void;
}) {
  // An issue without a slot of its own (a whole-Queue rule) is shown on the last row.
  const reasonsAt = (slot: number) =>
    issues.filter((issue) => (issue.slot ?? queue.length - 1) === slot).map((issue) => issue.message);
  return (
    <section className="queue" aria-label="Queue">
      <ol className="queue-rows">
        {Array.from({ length: Math.max(MAX_QUEUE_LENGTH, queue.length) }, (_, slot) => {
          const action = queue[slot];
          if (!action) {
            return (
              <li key={slot} className="queue-row empty" aria-label={`Empty slot ${slot + 1}`}>
                <span className="queue-number" aria-hidden="true">{slot + 1}</span>
              </li>
            );
          }
          const { name, target } = queueRowLabel(heroClass, heroId, action, nameOf);
          const reasons = reasonsAt(slot);
          return (
            <li
              key={slot}
              className={`queue-row${reasons.length > 0 ? " invalid" : ""}${resolutionTick === undefined ? "" : ` ${queueRowState(slot, resolutionTick)}`}`}
              title={reasons.join(" ")}
            >
              <span className="queue-number">{slot + 1}</span>
              <span className="queue-text">
                <span className="queue-name">
                  {name}
                </span>
                {target && <span className="queue-target">{target}</span>}
                {reasons.length > 0 && (
                  <span className="queue-reason" role="alert">
                    {reasons.join(" ")}
                  </span>
                )}
                {reasons.length === 0 && missHints.some(([hintSlot]) => hintSlot === slot) && (
                  <span className="queue-reason">{missHints.find(([hintSlot]) => hintSlot === slot)![1]}</span>
                )}
              </span>
              {resolutionTick === undefined && (
                <button type="button" className="queue-remove" disabled={disabled} aria-label={`Remove action ${slot + 1}`} onClick={() => onRemove(slot)}>
                  ×
                </button>
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}

type PlanLines = PlanningDisplay["lines"];

/** How a Hero is named in the Queue: its class, with "Enemy" for the other Squad. */
function nameOf(view: MatchView, heroId: string): string {
  const unit = [...view.heroes, ...view.enemies].find((candidate) => candidate.id === heroId);
  return unit ? `${heroId.startsWith(view.squad) ? "" : "Enemy "}${HERO_NAMES[unit.heroClass]}` : heroId;
}

/** What the Commit needs: the screen's props, the playback it starts and the state it resets for the next Round. */
interface CommitInputs {
  /** The props of the screen that the Commit uses. */
  props: { view: MatchView; submitPlan: (plan: HeroPlan) => Promise<SeatRoundResult>; onResolved: (view: SeatView) => void; online?: Pick<OnlineMatchUi, "deadline"> };
  resolution: Pick<Resolution, "playback" | "set">;
  deck: Pick<DeckAnimations, "queueRef" | "nextId" | "set">;
  unmounted: MutableRefObject<boolean>;
  deckAfterResolution: MutableRefObject<number | undefined>;
  dispatch: Dispatch;
  setSecondsLeft: (seconds: number) => void;
}

/** The Commit of the plan, by the player or by the planning timer, and the playback of the Resolution that follows. */
export function useCommit(inputs: CommitInputs) {
  const { props, resolution, unmounted, dispatch, setSecondsLeft } = inputs;
  const { view } = props;
  const commitRef = useLatest(commit);
  const committingRef = useRef(false);
  const timerRef = useRef<ReturnType<typeof setInterval>>(undefined);
  /** Counts failed Commits: the timer starts again, so a Round whose planning failed is not left without one. */
  const [commitFailures, setCommitFailures] = useState(0);
  // Online the server owns the timer: its absolute deadline replaces the local one, and at zero the server ends the Round (no empty plan from here).
  const serverDeadline = props.online?.deadline;
  useEffect(() => {
    committingRef.current = false;
    const deadline = serverDeadline ?? Date.now() + PLANNING_TIMER_SECONDS * 1000;
    setSecondsLeft(Math.max(0, Math.ceil((deadline - Date.now()) / 1000)));
    const interval = setInterval(() => {
      const left = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
      setSecondsLeft(left);
      if (left === 0) {
        clearInterval(interval);
        if (serverDeadline !== undefined) return;
        dispatch({ kind: "clearQueue" });
        void commitRef.current({ heroId: view.ownHero.id, queue: [], pitched: [] });
      }
    }, 250);
    timerRef.current = interval;
    return () => clearInterval(interval);
  }, [view, commitFailures, serverDeadline]);

  async function commit(toSubmit: HeroPlan) {
    // Set synchronously so a timeout during a manual Commit's submitPlan cannot submit a second plan.
    if (resolution.playback !== undefined || committingRef.current) return;
    committingRef.current = true;
    // Nothing stays in use while the plan waits and the Resolution plays (issue 574).
    dispatch({ kind: "committed" });
    // Online the clock keeps running after the Commit: the server's deadline ends the Round for the players still planning.
    if (serverDeadline === undefined) clearInterval(timerRef.current);
    resolution.set.resolutionStage("waiting");
    let result;
    try {
      result = await props.submitPlan(toSubmit);
    } catch (error) {
      // The Round stays open: Commit works again and the timer restarts. The error is only logged, nothing awaits `commit`.
      console.error(error);
      committingRef.current = false;
      resolution.set.resolutionStage(undefined);
      setCommitFailures((count) => count + 1);
      return;
    }
    resolution.set.resolutionStage("callout");
    await new Promise((resolve) => setTimeout(resolve, RESOLUTION_CALLOUT_MS));
    if (unmounted.current) return;
    const deckLeft = await playResolution(playbackPorts(inputs), result);
    if (deckLeft === undefined) return;
    inputs.deckAfterResolution.current = deckLeft;
    dispatch({ kind: "resolved" });
    props.onResolved(result.view);
  }
  return commit;
}

/** What the playback of the Resolution asks of the screen (resolution-playback.ts). */
function playbackPorts({ props, resolution, deck, unmounted }: CommitInputs): PlaybackPorts {
  return {
    view: props.view,
    isUnmounted: () => unmounted.current,
    queuedAnimations: () => deck.queueRef.current.length,
    nextBurnId: () => deck.nextId.current++,
    set: { ...resolution.set, ...deck.set },
  };
}

function CommitButton({ resolution, idle, online, onCommit }: { resolution: Pick<Resolution, "stage" | "playback" | "waitingForPlayers">; idle: boolean; online: OnlineMatchUi | undefined; onCommit: () => void }) {
  const { stage, playback, waitingForPlayers } = resolution;
  const label = stage ? resolutionCommitLabel(stage, playback?.tick ?? 0) : "Commit";
  const keycap = !stage && <KeyCap keys="Enter" />;
  if (!online) {
    return (
      <button type="button" className={`commit${stage ? " resolving" : ""}`} disabled={idle} onClick={onCommit}>
        {label}
        {keycap}
      </button>
    );
  }
  // A Commit that waits for the others counts as committed at once, before the server's list of commits says so.
  return <OnlineCommitButton online={{ ...online, committed: online.committed || waitingForPlayers }} resolving={stage !== undefined && !waitingForPlayers} idle={idle} label={label} keycap={keycap} onCommit={onCommit} />;
}

/** Online the button has a second face: after the Commit it grows to the left and says who is still planning (issue 545). */
function OnlineCommitButton({ online, resolving, idle, label, keycap, onCommit }: { online: OnlineMatchUi; resolving: boolean; idle: boolean; label: string; keycap: ReactNode; onCommit: () => void }) {
  const face = commitFaceOf(online, resolving);
  const committed = face !== CommitFace.Commit;
  return (
    <button type="button" className={`commit online face-${face}${resolving ? " resolving" : ""}`} disabled={committed || idle} aria-label={commitFaceLabel(face, online.commits)} onClick={onCommit}>
      <span className="commit-face commit-face-main" aria-hidden={committed}>
        {label}
        {keycap}
      </span>
      <span className="commit-face commit-face-wait" aria-hidden="true">
        <span className="commit-wait-title">{face === CommitFace.Queued ? "Commit queued" : "Waiting for players"}</span>
        <span className="commit-wait-note">{face === CommitFace.Queued ? "Sent when online" : waitingCountText(online.commits)}</span>
      </span>
    </button>
  );
}

/** The Queue of the Own Hero with its Commit button. */
interface CommitPanelProps {
  view: MatchView;
  state: PlanningState;
  resolution: Resolution;
  issues: readonly PlanIssue[];
  missHints: PlanLines["missHints"];
  opacity: number;
  commitIdle: boolean;
  online: OnlineMatchUi | undefined;
  dispatch: Dispatch;
  onCommit: () => void;
}

export function PlanningCommitPanel({ view, state, resolution, issues, missHints, opacity, commitIdle, online, dispatch, onCommit }: CommitPanelProps) {
  const selected = view.ownHero;
  const { playing, playback } = resolution;
  return (
    <section className="commit-panel" aria-label="Commit" style={{ opacity }}>
      <QueueColumn
        queue={state.queue}
        heroClass={selected.heroClass}
        heroId={selected.id}
        issues={issues}
        disabled={playing}
        resolutionTick={playing ? (playback?.tick ?? 0) : undefined}
        nameOf={(heroId) => nameOf(view, heroId)}
        missHints={missHints}
        onRemove={(index) => dispatch({ kind: "removeQueued", index })}
      />
      <CommitButton resolution={resolution} idle={commitIdle} online={online} onCommit={onCommit} />
    </section>
  );
}
