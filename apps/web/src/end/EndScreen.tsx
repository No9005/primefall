import { useEffect, useState } from "react";
import { CREDITS_TO_WIN, type GridPosition, HeroClass, MatchEndReason, type MatchResult, SquadId } from "game-core";
import { gameAudio } from "../audio/audio";
import type { EndingOutcome } from "../audio/audio-manifest";
import { END_SCENE_NAME, type EndOutcome, endScene } from "./end-scene";
import { END_SLOTS, endStreakTop, percentOfFrame } from "./end-menu";
import { StageLayer } from "../stage/StageLayer";
import "./end-screen.css";
import { useLatest } from "../use-latest";

/** The Hero of the player who speaks when the end music has played for a moment. */
interface EndHero {
  heroId: string;
  heroClass: HeroClass;
  tile: GridPosition | undefined;
}

/** The voice line comes this long after the end music starts; the music steps back for it. */
const END_VOICE_DELAY_MS = 4000;
/** A draw has no jingle: the loop fades in over 2 s and the line comes when that is over, this long after the screen appears. */
const DRAW_VOICE_DELAY_MS = 2000;

function endingOf(outcome: boolean | "draw"): EndingOutcome {
  if (outcome === "draw") return "draw";
  return outcome ? "victory" : "defeat";
}

const ART = `${import.meta.env.BASE_URL}assets/end/`;

interface EndScreenProps {
  result: MatchResult;
  /** The player's Squad. */
  squad: SquadId;
  seed: number;
  /** The Hero classes of the player's Squad (the Own Hero is shown in the middle). */
  squadHeroes?: readonly HeroClass[];
  /** Whose voice line plays over the end music. */
  hero?: EndHero;
  /** An online match: the rows are Rematch and Leave instead of Play again and Menu (issue 545). */
  online?: boolean;
  /** Play again, or in an online match Rematch (back to the Lobby). */
  onPlayAgain: () => void;
  /** Back to the Start screen, or in an online match Leave. */
  onMenu: () => void;
}

/**
 * The three Heroes of the picture: the Own Hero in the middle, the partners beside it.
 * @internal Exported for its test.
 */
export function lineupOf(squadHeroes: readonly HeroClass[] | undefined, player: HeroClass | undefined): [HeroClass, HeroClass, HeroClass] {
  const pool = squadHeroes && squadHeroes.length >= 3 ? [...squadHeroes] : Object.values(HeroClass);
  const middle = player && pool.includes(player) ? player : pool[0]!;
  const partners = pool.filter((heroClass) => heroClass !== middle);
  return [partners[0]!, middle, partners[1]!];
}

export function outcomeOf(result: MatchResult, squad: SquadId): EndOutcome {
  if (result.winner === undefined) return "draw";
  return result.winner === squad ? "victory" : "defeat";
}

function headline(result: MatchResult, squad: SquadId): string {
  if (result.winner === undefined) return "Draw";
  return result.winner === squad ? "Victory" : "Defeat";
}

function reasonText(result: MatchResult, squad: SquadId): string {
  const own = result.winner === squad;
  switch (result.reason) {
    case MatchEndReason.Credits:
      return `${own ? "Your Squad" : "The enemy Squad"} reached ${CREDITS_TO_WIN} Credits. ${scoreText(result, squad)}`;
    case MatchEndReason.AllHeroesExhausted:
      if (result.winner === undefined) return "All Heroes of both Squads are Exhausted.";
      return `All Heroes of ${own ? "the enemy Squad" : "your Squad"} are Exhausted.`;
    case MatchEndReason.RoundLimit: {
      const enemy = squad === SquadId.Left ? SquadId.Right : SquadId.Left;
      const tiebreak = result.scores[squad] === result.scores[enemy];
      const cards = tiebreak ? ` Equal scores: cards not in the Exile, you ${result.cardTotals[squad]}, enemy ${result.cardTotals[enemy]}.` : "";
      return `Round Limit reached. ${scoreText(result, squad)}${cards}`;
    }
  }
}

function scoreText(result: MatchResult, squad: SquadId): string {
  const enemy = squad === SquadId.Left ? SquadId.Right : SquadId.Left;
  return `Credits: you ${result.scores[squad]}, enemy ${result.scores[enemy]}.`;
}

export function EndScreen({ result, squad, seed, hero, squadHeroes, online = false, onPlayAgain, onMenu }: EndScreenProps) {
  const outcome = outcomeOf(result, squad);
  // The scene reads its line-up when it is created, which happens after this first render.
  useState(() => endScene.show({ outcome, heroes: lineupOf(squadHeroes, hero?.heroClass) }));
  // The highlight rests on Play Again until the pointer or the focus is on the other row (as in the start menu).
  const [row, setRow] = useState(0);
  const heroRef = useLatest(hero);
  // The end music: a jingle, then a quiet loop, and the Own Hero's line a few seconds in. A draw has no jingle: the quiet loop of the Defeat fades in over 2 s and the line comes
  // when the fade-in is over (the doors open about 1 s later).
  useEffect(() => {
    const outcome = result.winner === undefined ? "draw" : result.winner === squad;
    void gameAudio.enterScene({ name: "end", outcome: endingOf(outcome) });
    const timer = setTimeout(() => {
      if (heroRef.current) gameAudio.playMoment("matchEnd", heroRef.current, outcome);
    }, outcome === "draw" ? DRAW_VOICE_DELAY_MS : END_VOICE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [result.winner, squad]);
  // Online the first row is Rematch (back to the Lobby) and the second Leave; the handlers are the same two props.
  const rows = online
    ? ([
        { key: "rematch", label: "Rematch", testId: "rematch", run: onPlayAgain },
        { key: "leave", label: "Leave", testId: "leave", run: onMenu },
      ] as const)
    : ([
        { key: "playagain", label: "Play again", testId: "play-again", run: onPlayAgain },
        { key: "menu", label: "Menu", testId: "menu", run: onMenu },
      ] as const);
  return (
    <>
      <StageLayer scene={END_SCENE_NAME} />
      <section className={`end-screen end-${outcome}`} aria-label="Match result" data-testid="end-screen">
        {/* The title is a picture in the scene; this is its text for readers of the page. */}
        <h1 className="end-text">{headline(result, squad)}</h1>
        <div className="end-stage">
          <div className="end-streak" style={{ top: percentOfFrame(endStreakTop(END_SLOTS[row] ?? END_SLOTS[0])) }} aria-hidden="true" />
          {rows.map((entry, index) => {
            const slot = END_SLOTS[index]!;
            return (
              <button
                key={entry.key}
                type="button"
                className={index === row ? "end-item sel" : "end-item"}
                style={{ top: percentOfFrame(slot.top), height: percentOfFrame(slot.height), ["--art" as string]: `${(slot.art / slot.height) * 100}%` }}
                data-testid={entry.testId}
                aria-label={entry.label}
                onPointerEnter={() => setRow(index)}
                onFocus={() => setRow(index)}
                onClick={entry.run}
              >
                <img className="end-off" src={`${ART}menu-${entry.key}-off.png`} alt="" />
                <img className="end-on" src={`${ART}menu-${entry.key}-on.png`} alt="" />
              </button>
            );
          })}
        </div>
        <div className="end-facts">
          <p data-testid="end-reason">{reasonText(result, squad)}</p>
          <p>
            <span data-testid="end-round">Round {result.round}</span> · <span data-testid="end-seed">Seed {seed}</span>
          </p>
        </div>
      </section>
    </>
  );
}
