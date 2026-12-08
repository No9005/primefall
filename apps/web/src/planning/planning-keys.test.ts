import { cardIndex, HeroClass, ActionKind, type QueuedAction } from "game-core";
import { describe, expect, it } from "vitest";
import { InputMode, modeOfPointer } from "../input-mode";
import { planningCommand, undoTarget, USE_KEYS } from "./planning-keys";
import { CardUse } from "./planning-selection";

describe("planningCommand", () => {
  it("maps 1 to 9 to the Hand slot", () => {
    expect(planningCommand({ key: "1" })).toEqual({ kind: "card", slot: 0 });
    expect(planningCommand({ key: "5" })).toEqual({ kind: "card", slot: 4 });
  });

  it("maps Q, E and R to the uses of an open card, in the order of its faces, in either case", () => {
    expect(planningCommand({ key: "q" })).toEqual({ kind: "use", use: CardUse.Primary });
    expect(planningCommand({ key: "E" })).toEqual({ kind: "use", use: CardUse.Pitch });
    expect(planningCommand({ key: "r" })).toEqual({ kind: "use", use: CardUse.Move });
    expect(USE_KEYS).toEqual({ [CardUse.Primary]: "Q", [CardUse.Pitch]: "E", [CardUse.Move]: "R" });
  });

  it("maps W, Backspace, Enter and Escape", () => {
    expect(planningCommand({ key: "w" })).toEqual({ kind: "wait" });
    expect(planningCommand({ key: "Backspace" })).toEqual({ kind: "undo" });
    expect(planningCommand({ key: "Enter" })).toEqual({ kind: "commit" });
    expect(planningCommand({ key: "Escape" })).toEqual({ kind: "cancel" });
  });

  it("leaves other keys and browser shortcuts alone", () => {
    expect(planningCommand({ key: "x" })).toBeUndefined();
    expect(planningCommand({ key: "Tab" })).toBeUndefined();
    expect(planningCommand({ key: "r", ctrlKey: true })).toBeUndefined();
    expect(planningCommand({ key: "w", metaKey: true })).toBeUndefined();
    expect(planningCommand({ key: "1", altKey: true })).toBeUndefined();
  });
});

describe("undoTarget", () => {
  const move: QueuedAction = { kind: ActionKind.Wait, heroId: "h" } as QueuedAction;
  const card = cardIndex(HeroClass.Assassin, "Long Shot");

  it("takes back the last Queue action first, then the last Pitch", () => {
    expect(undoTarget([move], [card])).toBe("queue");
    expect(undoTarget([], [card])).toBe("pitch");
    expect(undoTarget([], [])).toBeUndefined();
  });
});

describe("modeOfPointer", () => {
  it("shows key hints after a mouse press and hides them after touch or pen", () => {
    expect(modeOfPointer("mouse")).toBe(InputMode.Keyboard);
    expect(modeOfPointer("touch")).toBe(InputMode.Touch);
    expect(modeOfPointer("pen")).toBe(InputMode.Touch);
  });
});
