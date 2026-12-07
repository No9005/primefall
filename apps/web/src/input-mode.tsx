import { useSyncExternalStore } from "react";

/**
 * Which kind of input the player used last. Key hints show only for keyboard and mouse players: a key press or a mouse
 * press switches them on, a touch or pen press switches them off. The start value comes from the pointer the device has.
 */
export enum InputMode {
  Touch = "touch",
  Keyboard = "keyboard",
}

let mode: InputMode | undefined;
const listeners = new Set<() => void>();

function startMode(): InputMode {
  return typeof window !== "undefined" && window.matchMedia("(pointer: fine) and (hover: hover)").matches ? InputMode.Keyboard : InputMode.Touch;
}

function set(next: InputMode) {
  if (mode === next) return;
  mode = next;
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void): () => void {
  if (listeners.size === 0) {
    mode ??= startMode();
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("pointerdown", onPointer, true);
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("pointerdown", onPointer, true);
    }
  };
}

const onKey = () => set(InputMode.Keyboard);
/**
 * A mouse press means the player has a keyboard too; a touch or a pen does not.
 * @internal Exported for its test.
 */
export const modeOfPointer = (pointerType: string): InputMode => (pointerType === "mouse" ? InputMode.Keyboard : InputMode.Touch);
const onPointer = (event: PointerEvent) => set(modeOfPointer(event.pointerType));

export function useInputMode(): InputMode {
  return useSyncExternalStore(subscribe, () => (mode ??= startMode()), () => InputMode.Touch);
}

/** A key cap that names the key of an action; nothing for a touch player. */
export function KeyCap({ keys, className }: { keys: string; className?: string }) {
  if (useInputMode() !== InputMode.Keyboard) return null;
  return (
    <kbd className={`keycap${className ? ` ${className}` : ""}`} aria-hidden="true">
      {keys}
    </kbd>
  );
}
