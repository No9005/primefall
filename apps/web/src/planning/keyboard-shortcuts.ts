// The keyboard and mouse shortcuts of the planning screen (planning-keys.ts maps a key to a command; this applies it).
import { MAX_QUEUE_LENGTH } from "game-core";
import { useEffect } from "react";
import { type PlanningCommand, planningCommand, typesText } from "./planning-keys";
import { tap as tapPull } from "./card-pull";
import type { Dispatch, OwnHero, PlanningState } from "./planning-state";
import type { ApplyPull, PulledCardView } from "./card-gestures";

/** What the keyboard and mouse shortcuts act on. */
interface ShortcutInputs {
  selected: OwnHero;
  state: PlanningState;
  dispatch: Dispatch;
  pulledFaces: PulledCardView["pulledFaces"];
  applyPull: ApplyPull;
  commit: () => void;
  canCommit: boolean;
  /** The Resolution plays, the Hand is drawn or the Deck is Exhausted: no shortcut works. */
  locked: boolean;
}

/**
 * Keyboard and mouse shortcuts of the planning screen. Each one does what the matching tap does, and nothing while the
 * Resolution plays, the Hand is drawn or the Deck is Exhausted. Right mouse button and Escape take back the card in use.
 */
export function useKeyboardShortcuts({ selected, state, dispatch, pulledFaces, applyPull, commit, canCommit, locked }: ShortcutInputs) {
  const { queue, pull, armed, aiming } = state;
  function run(command: PlanningCommand) {
    if (command.kind === "card") {
      const card = selected.hand[command.slot];
      if (card !== undefined) dispatch({ kind: "toggleCard", card, opens: true });
    } else if (command.kind === "use") {
      const face = pull.phase === "parked" ? pulledFaces.find((candidate) => candidate.face === command.use) : undefined;
      if (face && face.reason === undefined) applyPull(tapPull(pull, command.use));
    } else if (command.kind === "wait") {
      if (queue.length < MAX_QUEUE_LENGTH) dispatch({ kind: "wait" });
    } else if (command.kind === "undo") dispatch({ kind: "undo" });
    else if (command.kind === "commit") {
      if (canCommit) commit();
    } else dispatch({ kind: "putBack" });
  }
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      const command = planningCommand(event);
      if (!command || locked || typesText(event.target)) return;
      // Enter must not also press the focused button, Backspace must not leave the page.
      if (command.kind === "commit" || command.kind === "undo") event.preventDefault();
      run(command);
    }
    // The browser menu is held back only where the right mouse button takes a card back.
    function onContextMenu(event: MouseEvent) {
      const cardInUse = armed !== undefined || aiming !== undefined || pull.phase !== "idle";
      if (locked || !cardInUse || !(event.target as Element | null)?.closest(".planning")) return;
      event.preventDefault();
      dispatch({ kind: "putBack" });
    }
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("contextmenu", onContextMenu);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("contextmenu", onContextMenu);
    };
  });
}
