// The gestures on a card of the Hand: pressing, pulling it up to its faces and dropping it on the board or the Energy pill. The state
// machine is card-pull.ts and the drop mapping card-drag.ts; this wires them to the pointer and draws the pulled card.
import { type CardIndex, HERO_DECKS } from "game-core";
import { type MutableRefObject, type PointerEvent as ReactPointerEvent, useEffect, useRef, useState } from "react";
import { gameAudio } from "../audio/audio";
import { PulledCard } from "./game-parts";
import { cancel as cancelPull, type Face, faceReveal, faceViews, MIDDLE_LINE, move as movePull, press as pressCard, type PullState, release as releasePull, showsFaces, tap as tapPull } from "./card-pull";
import type { BoardPicker, Point, Rect } from "../board/board-layout";
import { type DropLayout, type DropPlaces, type DropUse, resolveDrop } from "./card-drag";
import type { Dispatch, OwnHero, PlanningState } from "./planning-state";
import { actionUsesCard, CardUse, cardUseReasons, describeEffects } from "./planning-selection";

/** The pulled card and the faces of its uses, each with the reason it cannot be chosen, if any. */
export function pulledCardOf(selected: OwnHero, heldInHand: CardIndex | undefined, { queue, pitched }: PlanningState) {
  const pulledCard = heldInHand === undefined ? undefined : HERO_DECKS[selected.heroClass][heldInHand]!;
  const pulledFaces =
    heldInHand === undefined || pulledCard === undefined
      ? []
      : faceViews(pulledCard, cardUseReasons(selected.heroClass, heldInHand, queue, pitched), { primary: describeEffects(pulledCard.effects) ?? "" });
  return { pulledCard, pulledFaces };
}

export type PulledCardView = ReturnType<typeof pulledCardOf>;

/** The enabled face under a point, if any. */
function faceAt(point: Point): Face | undefined {
  const element = document.elementFromPoint(point.x, point.y)?.closest<HTMLElement>("[data-face]");
  return element && element.getAttribute("aria-disabled") !== "true" ? (element.dataset.face as Face) : undefined;
}

/** The use a pulled card released at `point` performs, if the point is a drop zone that is allowed right now. */
export function dropAt(point: Point, state: PlanningState, context: { selected: OwnHero; heldInHand: CardIndex | undefined; dragPlaces: DropPlaces | undefined; pickBoard: BoardPicker | undefined; energyPill: HTMLElement | null }): { card: CardIndex; drop: DropUse } | undefined {
  const { pull } = state;
  const { selected, heldInHand, dragPlaces, pickBoard, energyPill } = context;
  if (pull.phase !== "pulled" || !dragPlaces || !pickBoard || heldInHand !== pull.card) return undefined;
  const rectOf = (element: Element | null): Rect => {
    const box = element?.getBoundingClientRect();
    return box ? { left: box.left, top: box.top, right: box.right, bottom: box.bottom } : { left: 0, top: 0, right: -1, bottom: -1 };
  };
  const layout: DropLayout = {
    board: { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight },
    energyOrb: rectOf(energyPill),
    hud: [".hand-column", ".commit-panel"].map((selector) => rectOf(document.querySelector(selector))),
    pickBoard,
  };
  const drop = resolveDrop(point, layout, dragPlaces, cardUseReasons(selected.heroClass, pull.card, state.queue, state.pitched));
  return drop && { card: pull.card, drop };
}

export type ApplyPull = (pulled: { state: PullState; chosen?: { card: CardIndex; face: Face } }) => void;

/** The pull of a card applied to the plan; choosing Pitch on its faces plays the Pitch sound. */
export function pullApplier(selected: OwnHero, dispatch: Dispatch): ApplyPull {
  return ({ state, chosen }) => {
    const owner = { heroId: selected.id, heroClass: selected.heroClass };
    dispatch({ kind: "pull", pull: state, ...(chosen && { chosen: { ...chosen, owner } }) });
    if (chosen?.face === CardUse.Pitch) gameAudio.playMoment("cardPitched", { heroId: selected.id, heroClass: selected.heroClass, tile: selected.position });
  };
}

/**
 * The gesture on a card of the Hand: pressing starts it, the window listeners follow the pointer, and the release chooses a face,
 * drops the card on a place that takes it, or puts it back.
 */
export function useCardGesture(planning: { latest: MutableRefObject<PlanningState>; dispatch: Dispatch; playing: boolean }, applyPull: ApplyPull, drop: (point: Point) => { card: CardIndex; drop: DropUse } | undefined) {
  const { latest, dispatch, playing } = planning;
  const gesture = useRef<{ pointerId: number } | undefined>(undefined);
  // The window listeners must be the same functions when added and removed, so they call the latest handlers.
  const dragHandlers = useRef<{ move: (event: PointerEvent) => void; end: (event: PointerEvent) => void }>({ move: () => {}, end: () => {} });
  const [{ onDragMove, onDragEnd }] = useState(() => ({
    onDragMove: (event: PointerEvent) => dragHandlers.current.move(event),
    onDragEnd: (event: PointerEvent) => dragHandlers.current.end(event),
  }));
  const stopListening = () => {
    window.removeEventListener("pointermove", onDragMove);
    window.removeEventListener("pointerup", onDragEnd);
    window.removeEventListener("pointercancel", onDragEnd);
  };
  useEffect(() => stopListening, [onDragMove, onDragEnd]);
  dragHandlers.current.move = (event) => {
    if (event.pointerId !== gesture.current?.pointerId) return;
    dispatch({ kind: "pull", pull: movePull(latest.current.pull, { x: event.clientX, y: event.clientY }) });
  };
  dragHandlers.current.end = (event) => {
    if (event.pointerId !== gesture.current?.pointerId) return;
    gesture.current = undefined;
    stopListening();
    if (event.type === "pointercancel") return dispatch({ kind: "pull", pull: cancelPull() });
    const point = { x: event.clientX, y: event.clientY };
    const face = faceAt(point);
    const dropped = face === undefined ? drop(point) : undefined;
    if (dropped) dispatch({ kind: "drop", ...dropped });
    else applyPull(releasePull(latest.current.pull, face, window.innerHeight * MIDDLE_LINE));
  };
  function startCardPress(card: CardIndex, event: ReactPointerEvent) {
    if (playing || gesture.current || (event.pointerType === "mouse" && event.button !== 0)) return;
    // A mouse press must not start a text selection or a native drag, which would cancel the pointer gesture (the click still fires).
    if (event.pointerType === "mouse") event.preventDefault();
    const { queue, pitched } = latest.current;
    if (queue.some((action) => actionUsesCard(action, card)) || pitched.includes(card)) return;
    gesture.current = { pointerId: event.pointerId };
    dispatch({ kind: "pull", pull: pressCard(card, { x: event.clientX, y: event.clientY }) });
    window.addEventListener("pointermove", onDragMove);
    window.addEventListener("pointerup", onDragEnd);
    window.addEventListener("pointercancel", onDragEnd);
  }
  return startCardPress;
}

export function PulledCardOverlay({ selected, pull, latest, pulled, applyPull }: { selected: OwnHero; pull: PullState; latest: MutableRefObject<PlanningState>; pulled: PulledCardView; applyPull: ApplyPull }) {
  const { pulledCard, pulledFaces } = pulled;
  if (!pulledCard) return null;
  return (
    <PulledCard
      card={pulledCard}
      heroClass={selected.heroClass}
      faces={showsFaces(pull) ? pulledFaces : undefined}
      floatingAt={pull.phase === "pulled" ? pull.point : undefined}
      reveal={pull.phase === "pulled" ? faceReveal(pull.point.y, document.querySelector(".hand")?.getBoundingClientRect().top ?? Infinity) : 1}
      onFace={(face) => applyPull(tapPull(latest.current.pull, face))}
      onOutside={() => applyPull(tapPull(latest.current.pull, undefined))}
    />
  );
}
