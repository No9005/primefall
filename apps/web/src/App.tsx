import { type HeroClass, squadOfSeat } from "game-core";
import { createLocalSeatMatch } from "game-core/local-host";
import { useEffect, useRef, useState } from "react";
import { aiPlanner } from "./match/ai-planner";
import { EndDoors } from "./end/EndDoors";
import { EndScreen, outcomeOf } from "./end/EndScreen";
import { END_SCENE_NAME } from "./end/end-scene";
import { TitleScreen } from "./title/TitleScreen";
import { NotstromIntroFlash, NotstromIntro } from "./intro/NotstromIntro";
import { notstromIntroPlays } from "./intro/notstrom-intro";
import { terminalAnimated, terminalShows } from "./title/contract-terminal";
import { configuredServerUrl, type RemoteHost } from "./match/remote-host";
import { holdOnlineHost, takeOnlineHost } from "./match/online-handoff";
import { createOnlineSeatMatch, isSavable, type PlayableMatch } from "./match/online-match";
import { parseLobbyId } from "protocol";
import { clearSavedMatch, loadSavedMatch, parseOwnHero, saveMatch } from "./match/match-storage";
import { type MatchView, matchViewOf } from "./match/match-view";
import { FogWipe } from "./intro/FogWipe";
import { HeroSelectScreen } from "./hangar/HeroSelectScreen";
import { BOARD_SCENE_NAME } from "./board/board-scene";
import { preloadScene } from "./stage/StageLayer";
import { onlinePreviewOf, onlineUiOf } from "./planning/online-markers";
import { useRemoteSnapshot } from "./planning/OnlineHud";
import { PlanningScreen } from "./planning/PlanningScreen";
import { gameAudio } from "./audio/audio";

const newSeed = () => Date.now() >>> 0;

/** A start parameter (?hero=controller) names the Own Hero, so the Hero Select is skipped. */
const startParameters = new URLSearchParams(window.location.search);
/** The online state the screenshot tool asks for with `?online=`; a real online match will pass its own. */
const onlinePreview = onlinePreviewOf(startParameters);

/** The view of the human's Seat in the running match; it is saved (or, for a finished match, forgotten) whenever it changes. */
function useMatchView(match: PlayableMatch | undefined) {
  const [view, setView] = useState<MatchView>();

  // The match is at the start of a Round whenever the view changes; save it, or forget a finished match.
  useEffect(() => {
    // Only an offline match is saved: an online one lives on the server.
    if (!match || !view || !isSavable(match)) return;
    if (view.result) clearSavedMatch();
    else saveMatch(match);
  }, [match, view]);

  useEffect(() => {
    setView(undefined);
    if (!match) return;
    let cancelled = false;
    void match.getSeatView().then((seatView) => {
      if (!cancelled) setView(matchViewOf(seatView));
    });
    return () => {
      cancelled = true;
    };
  }, [match]);
  return [view, setView] as const;
}

interface MatchScreenProps {
  view: MatchView;
  match: PlayableMatch;
  /** The connection of an online match: its markers (issue 545) come from it. */
  host?: RemoteHost;
  onResolved: (view: MatchView) => void;
  onPlayAgain: () => void;
  onMenu: () => void;
}

/** Whether the map behind the fog wipe has drawn its first picture (the stage root says so, ADR 0026 rule 10). */
const boardSceneReady = (): boolean => document.querySelector(`[data-scene="${BOARD_SCENE_NAME}"][data-scene-ready="true"]`) !== null;

/** Whether the end screen behind the doors has drawn its first picture (the stage root says so, ADR 0026 rule 10). */
const endSceneReady = (): boolean => document.querySelector(`[data-scene="${END_SCENE_NAME}"][data-scene-ready="true"]`) !== null;

/**
 * The running match (planning and Resolution) or, once it has a result, the end screen. The way from the map to the end screen is the hangar doors: they
 * shut over the map (the last view of the match stays under them), the end screen takes its place behind the shut doors (the doors wait there until its
 * picture is drawn; the end scene is not preloaded, because the board and the end scene share the Hero sheets and the board forgets them when it is left), and they open on it.
 * A match that is finished when the screen opens (Resume) has no map to shut the doors over: it is the end screen from the start.
 */
function MatchScreen({ view, match, host, onResolved, onPlayAgain, onMenu }: MatchScreenProps) {
  const lastPlayed = useRef(view);
  if (!view.result) lastPlayed.current = view;
  const snapshot = useRemoteSnapshot(host);
  const online = snapshot ? { ...onlineUiOf(snapshot, lastPlayed.current), onLeave: onMenu } : onlinePreview;
  const [shut, setShut] = useState(() => view.result !== undefined);
  const [doorsDone, setDoorsDone] = useState(false);
  const { ownHero } = view;
  const playerSquad = squadOfSeat(match.seat);
  const hero = { heroId: ownHero.id, heroClass: ownHero.heroClass, tile: ownHero.position };
  const finished = view.result !== undefined;
  return (
    <>
      {view.result && shut ? (
        <EndScreen
          result={view.result}
          squad={playerSquad}
          seed={match.seed}
          hero={hero}
          squadHeroes={view.heroes.map((own) => own.heroClass)}
          online={online !== undefined}
          onPlayAgain={onPlayAgain}
          onMenu={onMenu}
        />
      ) : (
        <PlanningScreen
          view={lastPlayed.current}
          submitPlan={(plan) => match.submitPlan(plan)}
          getAllyPlan={() => match.getAllyPlan()}
          onResolved={(seatView) => onResolved(matchViewOf(seatView))}
          online={online}
        />
      )}
      {finished && !doorsDone && view.result && (
        <EndDoors outcome={outcomeOf(view.result, playerSquad)} onShut={() => setShut(true)} onDone={() => setDoorsDone(true)} endReady={endSceneReady} />
      )}
    </>
  );
}

/** "Start" opens the Contract Terminal (issue #544), which hands over to the flight to the Notstrom once the contract is taken; `undefined` where the terminal is skipped. */
function terminalOptions() {
  if (!terminalShows({ parameters: startParameters, automated: navigator.webdriver })) return undefined;
  return {
    animated: terminalAnimated(window.matchMedia("(prefers-reduced-motion: reduce)").matches, navigator.webdriver, startParameters),
    serverUrl: configuredServerUrl(),
    inviteLobbyId: parseLobbyId(startParameters.get("lobby")),
  };
}

/** The online contract the terminal handed over (issue #562): its Hero Select is per Seat and the match is played on the server. */
function useOnlineContract() {
  const [online, setOnline] = useState<RemoteHost>();
  return {
    online,
    setOnline,
    /** The match is over and the Lobby opens again: the terminal takes the connection back. */
    toLobby() {
      if (online) holdOnlineHost(online);
      setOnline(undefined);
    },
    /** The contract is left for good. */
    leave() {
      online?.close();
      setOnline(undefined);
    },
  };
}

export function App() {
  // A fresh seed per match; the start and end screens show it for bug reports.
  const [seed, setSeed] = useState(newSeed);
  // The running match; there is none before the match starts.
  const [match, setMatch] = useState<PlayableMatch>();
  // Before the match: the start screen, the Hero Select (Play), which run from static data and never touch the match or the saved match.
  const [entry, setEntry] = useState<"start" | "notstrom-intro" | "select" | "replay">("start");
  const [flash, setFlash] = useState(false);
  // The online contract the terminal handed over: its Hero Select is per Seat (issue #562), and the match starts on the server.
  const contract = useOnlineContract();
  const { online, setOnline } = contract;
  // The fog wipe from the Hero Select to the map runs from the tap on DEPLOY; the match starts behind it, when the fog has closed.
  const [wipe, setWipe] = useState(false);
  // A match saved by an earlier visit, offered for Resume on the start screen.
  const [saved, setSaved] = useState(loadSavedMatch);
  // The class the human plays in the next new match: set by the start parameter (?hero=controller) or the Hero Select. A resumed match keeps its Seat.
  const [ownHero, setOwnHero] = useState<HeroClass>(() => parseOwnHero(startParameters.get("hero")));
  const [view, setView] = useMatchView(match);
  // A browser plays sound only after a tap: the first one arms it.
  useEffect(() => gameAudio.armUnlock(), []);
  /** Starts the match with the seed of the start screen; the human takes the first Seat of the Left Squad with the chosen class. */
  function beginMatch() {
    const seat = online?.snapshot().seat; // an online contract plays on the server, in the Seat taken in the Lobby
    setMatch(online && seat ? createOnlineSeatMatch(online, seat) : createLocalSeatMatch(seed, ownHero, aiPlanner));
  }

  /** Back to the Hero Select ("replay": its Back leads to the start screen); the next match starts there with a new seed and the Hero picked then. */
  function playAgain() {
    // Online: back to the Lobby of the contract. The start screen opens the terminal there, with the connection held for it.
    const toLobby = online !== undefined;
    contract.toLobby();
    setSeed(newSeed());
    setMatch(undefined);
    if (!toLobby) setSaved(undefined);
    setEntry(toLobby ? "start" : "replay");
  }

  /** Back to the Start screen with a fresh match; an online contract is left. */
  function toMenu() {
    contract.leave();
    playAgain();
    setEntry("start");
  }

  const notstromIntro = !startParameters.has("hero") && notstromIntroPlays(startParameters);
  const terminal = terminalOptions();

  function renderStart() {
    if (entry === "notstrom-intro") return <NotstromIntro onDone={(playedToEnd) => { setFlash(playedToEnd); setEntry("select"); }} />;
    if (entry === "select" || entry === "replay") {
      return (
        <HeroSelectScreen
          {...(online ? { online } : {})}
          onBack={() => { setOnline(undefined); setEntry("start"); }}
          onStart={(hero) => {
            setOwnHero(hero);
            preloadScene(BOARD_SCENE_NAME); // the map loads while the Heroes walk and the fog closes
            setWipe(true);
          }}
        />
      );
    }
    return (
      <TitleScreen
        seed={seed}
        canResume={saved !== undefined}
        notstromIntro={notstromIntro}
        {...(terminal ? { terminal } : {})}
        onPlay={() => {
          const handed = takeOnlineHost();
          if (handed) setOnline(handed);
          if (startParameters.has("hero") && !handed) beginMatch();
          else setEntry(notstromIntro ? "notstrom-intro" : "select");
        }}
        onResume={() => {
          if (!saved) return;
          setSeed(saved.seed);
          setMatch(saved);
        }}
      />
    );
  }

  function renderScreen() {
    if (!match) return renderStart();
    if (!view) return <p className="loading">Loading…</p>;
    return <MatchScreen key={match.seed} view={view} match={match} host={online} onResolved={setView} onPlayAgain={playAgain} onMenu={toMenu} />;
  }

  return (
    <main className={wipe ? "app fog-wiping" : "app"}>
      <div className="rotate-notice">Rotate your device</div>
      {renderScreen()}
      {wipe && <FogWipe onCovered={beginMatch} onDone={() => setWipe(false)} mapReady={boardSceneReady} />}
      {flash && <NotstromIntroFlash onGone={() => setFlash(false)} />}
    </main>
  );
}
