import { ActionKind, HeroClass, reachableMoveDestinations } from "game-core";
import { createLocalSeatMatch } from "game-core/local-host";
import { describe, expect, it } from "vitest";
import { IDLE } from "./card-pull";
import { matchViewOf } from "../match/match-view";
import { NO_WALKS } from "../board/board-display";
import { createPlanningDisplay, type PlanningDisplayInputs } from "./planning-display";

async function planningInputs(): Promise<PlanningDisplayInputs> {
  const view = matchViewOf(await createLocalSeatMatch(7, HeroClass.Assassin).getSeatView());
  return {
    view,
    planning: { selectedId: view.ownHero.id, queue: [], pitched: [], armed: undefined, aiming: undefined, pull: IDLE },
    playback: undefined,
    playing: false,
    allyPlan: undefined,
    scoresAfter: undefined,
    zonesAfter: undefined,
    forceContested: false,
  };
}

describe("createPlanningDisplay", () => {
  it("numbers the planned Moves on the board and draws the Own Hero's path", async () => {
    const inputs = await planningInputs();
    const destination = reachableMoveDestinations(inputs.view.ownHero.position, inputs.view.grid)[0]!;
    const card = inputs.view.ownHero.hand[0]!;
    const { board } = createPlanningDisplay()({ ...inputs, planning: { ...inputs.planning, queue: [{ kind: ActionKind.Move, card, destination }] } });

    expect(board.markers).toEqual([{ position: destination, label: "1" }]);
    expect(board.paths.some((path) => path.heroId === inputs.view.ownHero.id)).toBe(true);
  });

  it("lights the tiles an armed Move can reach, and none while the Resolution plays", async () => {
    const inputs = await planningInputs();
    const derive = createPlanningDisplay();
    const armed = { ...inputs, planning: { ...inputs.planning, armed: inputs.view.ownHero.hand[0]! } };

    expect(derive(armed).board.highlights).toEqual(reachableMoveDestinations(inputs.view.ownHero.position, inputs.view.grid));
    expect(derive({ ...armed, playing: true }).board.highlights).toEqual([]);
  });

  it("shows nothing of a Resolution while the Squad plans", async () => {
    const { board } = createPlanningDisplay()(await planningInputs());

    expect(board.hitIds).toEqual([]);
    expect(board.effects).toEqual([]);
    expect(board.walks).toBe(NO_WALKS);
    expect(board.sightAfter).toBeUndefined();
  });

  it("gives back the same overlays while their inputs stay the same, so the board does not redraw them", async () => {
    const inputs = await planningInputs();
    const derive = createPlanningDisplay();
    const first = derive(inputs).board;
    const again = derive({ ...inputs, planning: { ...inputs.planning } }).board;

    for (const key of ["paths", "highlights", "markers", "targetLines", "shotLines", "marks", "placedCover", "heroes", "enemies"] as const) {
      expect(again[key], key).toBe(first[key]);
    }
  });

  it("draws the overlays anew once the plan changes", async () => {
    const inputs = await planningInputs();
    const derive = createPlanningDisplay();
    const first = derive(inputs).board;
    const destination = reachableMoveDestinations(inputs.view.ownHero.position, inputs.view.grid)[0]!;
    const moved = derive({ ...inputs, planning: { ...inputs.planning, queue: [{ kind: ActionKind.Move, card: inputs.view.ownHero.hand[0]!, destination }] } }).board;

    expect(moved.markers).not.toBe(first.markers);
    expect(moved.paths).not.toBe(first.paths);
  });
});
