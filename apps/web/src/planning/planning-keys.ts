import type { QueuedAction } from "game-core";
import type { CardIndex } from "game-core";
import { CardUse } from "./planning-selection";

/** What a key press asks the planning screen to do. The screen applies it the way the matching tap would. */
export type PlanningCommand =
  | { kind: "card"; slot: number }
  | { kind: "use"; use: CardUse }
  | { kind: "wait" }
  | { kind: "undo" }
  | { kind: "commit" }
  | { kind: "cancel" };

/** The keys of the three uses of an open card, in the left-to-right order of its faces. */
export const USE_KEYS: Record<CardUse, string> = { [CardUse.Primary]: "Q", [CardUse.Pitch]: "E", [CardUse.Move]: "R" };

const USE_OF_KEY = new Map<string, CardUse>(Object.entries(USE_KEYS).map(([use, key]) => [key.toLowerCase(), use as CardUse]));

/** The command of a key press, or undefined for a key the planning screen does not use. Shortcuts with Ctrl, Alt or Meta belong to the browser. */
export function planningCommand(event: { key: string; ctrlKey?: boolean; altKey?: boolean; metaKey?: boolean }): PlanningCommand | undefined {
  if (event.ctrlKey || event.altKey || event.metaKey) return undefined;
  const key = event.key.toLowerCase();
  if (/^[1-9]$/.test(key)) return { kind: "card", slot: Number(key) - 1 };
  const use = USE_OF_KEY.get(key);
  if (use) return { kind: "use", use };
  switch (key) {
    case "w":
      return { kind: "wait" };
    case "backspace":
      return { kind: "undo" };
    case "enter":
      return { kind: "commit" };
    case "escape":
      return { kind: "cancel" };
    default:
      return undefined;
  }
}

/** What Backspace takes back: the last action of the Queue, otherwise the last Pitch. */
export function undoTarget(queue: readonly QueuedAction[], pitched: readonly CardIndex[]): "queue" | "pitch" | undefined {
  if (queue.length > 0) return "queue";
  return pitched.length > 0 ? "pitch" : undefined;
}

/** A key press that belongs to a text field (or a menu) is not a shortcut. */
export function typesText(target: EventTarget | null): boolean {
  const element = target as HTMLElement | null;
  return Boolean(element?.closest?.("input, textarea, select, [contenteditable='true']"));
}
