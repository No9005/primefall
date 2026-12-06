import { HeroClass } from "game-core";
import { useEffect, useReducer, useRef, useState } from "react";
import { gameAudio } from "./audio";
import { type ClipName, HANGAR_HEROES, HangarHeroes, HERO_OF } from "./hangar-select";
import { HANGAR_SCENE_NAME, HANGAR_SHIFT, hangarScene, PLACE } from "./hangar-scene";
import { HERO_NAMES, HERO_PROFILES, SELECTABLE_HEROES } from "./hero-select";
import { OnlineEnd, OnlineStatus, useOnlineSelect } from "./OnlineHeroSelect";
import type { RemoteHost } from "./remote-host";
import { StageLayer } from "./StageLayer";
import { computeFit } from "./stage-fit";
import "./hero-select.css";
import "./hangar-select.css";

// The Hero Select in the hangar of the Notstrom (docs/design/decisions.md, the design canvas "Hangar: Max, Tilly and Kit"). The picture (the
// hangar, the lamps, dust, the three Heroes with their shadows and name plates) is the scene "hangar" on the stage (hangar-scene.ts, ADR 0026).
// This screen owns the machine of the three Heroes (hangar-select.ts) and the UI over the canvas: a tap area for each Hero, BACK and DEPLOY.
// The Side Select still uses the 844 x 390 stage of the earlier Hero Select.

export const SCREEN = { width: 844, height: 390 };
/** BACK and DEPLOY: their size in design pixels, how far they stand above the frame's lower edge, and how far from the edge of the window (CSS pixels). */
const NAV = { width: 150, height: 45, lift: 14, edge: 20, deployWidth: 195 };

export const prefersReducedMotion = (): boolean => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

const windowFit = () => computeFit(window.innerWidth, window.innerHeight, window.devicePixelRatio);

interface HeroSelectScreenProps {
  /** The Hero chosen when the screen opens (none: all three idle and DEPLOY waits). */
  initial?: HeroClass;
  onBack: () => void;
  onStart: (hero: HeroClass) => void;
  /** An online contract (issue #562): the connection of the Lobby. The Hero is chosen for the Seat taken there, DEPLOY signs instead of starting, and the match starts on the server (`onStart` runs when it does). */
  online?: RemoteHost;
}

/** The sounds that belong to a clip of a Hero as it begins (Tilly's act: fiddling, the arm tearing off, her gasp; Max's one shot): the cues `hangarClip` of the manifests. */
function playClipSounds(hero: (typeof HANGAR_HEROES)[number], clip: ClipName): void {
  gameAudio.playMoment("hangarClip", { heroId: `select-${HERO_OF[hero]}`, heroClass: HERO_OF[hero], tile: undefined }, undefined, clip);
}

/** How loud the ambience of the map is in the hangar against the match (1): the music and the Heroes' sounds come first. A first guess, to be tuned by ear. */
const HANGAR_AMBIENCE_LEVEL = 0.5;
/** The sounds of the map ambience that the hangar leaves out: the hum of the plasma core makes no sense there (it is the hum of the Prime Zone of the map), and the sparks come from its own fuse boxes. */
const HANGAR_WITHOUT = ["loop.core", "sfx.spark"];

/**
 * A tap on a Hero. A tap that chooses one first silences what runs (also the clip sounds of the Hero that was chosen before), and only then starts the clip
 * of the tap, whose sounds must not be cut; then the line of the choice and, for Tilly, the hum of her drone.
 */
function tapHero(heroes: HangarHeroes | undefined, hero: (typeof HANGAR_HEROES)[number]): void {
  if (!heroes) return;
  if (!heroes.players[hero].selected) gameAudio.stopAll();
  const now = heroes.tap(hero);
  if (now) gameAudio.playMoment("heroSelected", { heroId: `select-${HERO_OF[now]}`, heroClass: HERO_OF[now], tile: undefined });
  gameAudio.setSelectDrone(now === "tilly"); // Tilly's drone hums while she is the chosen Hero
}

/** The sounds of the hangar: the Heroes' lines load while the player looks at them, the music and the ambience play; leaving the screen silences all of it. */
function useHangarSounds(): void {
  useEffect(() => {
    let leaving = false;
    void Promise.all([gameAudio.load(SELECTABLE_HEROES), gameAudio.loadMap().then(() => !leaving && gameAudio.startAmbience(HANGAR_AMBIENCE_LEVEL, HANGAR_WITHOUT))]);
    // The intro of the music plays under the Hero Select, and the ambience of the map (the hangar is part of the hauler) quietly under that.
    void gameAudio.loadMusic("intro").then(() => {
      gameAudio.startIntro();
      // The music of the match is loaded while the Hero is picked.
      void gameAudio.loadMusic("match");
    });
    return () => {
      leaving = true;
      gameAudio.stopAll();
      gameAudio.stopIntro();
      gameAudio.stopAmbience();
    };
  }, []);
}

/** The machine of the three Heroes, attached to the hangar scene while the screen is open; `redraw` re-renders the UI over it. */
function useHangarHeroes(initial: HeroClass | undefined, redraw: () => void) {
  const heroes = useRef<HangarHeroes | undefined>(undefined);
  useEffect(() => {
    const made = new HangarHeroes(() => {
      redraw();
      hangarScene.invalidate();
    }, prefersReducedMotion(), undefined, playClipSounds);
    heroes.current = made;
    made.start(initial);
    hangarScene.attach(made);
    hangarScene.sounds = (sound) => gameAudio.playHangarSound(sound);
    redraw();
    return () => {
      hangarScene.attach(undefined);
      hangarScene.sounds = undefined;
      made.dispose();
      heroes.current = undefined;
    };
    // The screen opens once with its initial Hero.
  }, []);
  return heroes;
}

export function HeroSelectScreen({ initial, onBack, onStart, online }: HeroSelectScreenProps) {
  const net = useOnlineSelect(online);
  const [fit, setFit] = useState(windowFit);
  const [, redraw] = useReducer((count: number) => count + 1, 0);
  const heroes = useHangarHeroes(initial, redraw);
  useHangarSounds();

  useEffect(() => {
    const onResize = () => setFit(windowFit());
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  const all = heroes.current?.players;
  const chosen = heroes.current?.selected;

  const tap = (hero: (typeof HANGAR_HEROES)[number]) => {
    tapHero(heroes.current, hero);
    const now = heroes.current?.selected;
    if (net && now) net.pick(HERO_OF[now]);
  };
  // Everybody signed: the match starts on the server and the map follows (App.tsx), with the own Seat's Hero.
  const started = net?.view.end === "started";
  useEffect(() => {
    if (started) onStart(chosen ? HERO_OF[chosen] : HeroClass.Bruiser);
  }, [started]);
  const back = () => {
    net?.leave();
    onBack();
  };

  const nav = { width: NAV.width * fit.scale, height: NAV.height * fit.scale, bottom: fit.offsetY + NAV.lift * fit.scale };
  return (
    <>
      <StageLayer scene={HANGAR_SCENE_NAME} />
      <section className="hero-select hangar-select" aria-label="Hero Select" data-testid="hero-select">
        <div className="hg-frame" style={{ left: fit.offsetX, top: fit.offsetY, transform: `scale(${fit.scale})` }}>
          {[...HANGAR_HEROES].reverse().map((hero) => {
            const { hit } = PLACE[hero];
            const heroClass = HERO_OF[hero];
            return (
              <button
                key={hero}
                type="button"
                className="hg-hit"
                style={{ left: hit.left, top: hit.top - HANGAR_SHIFT, width: hit.width, height: hit.height, zIndex: hit.z }}
                aria-pressed={all ? all[hero].selected : false}
                aria-label={`${HERO_PROFILES[heroClass].name}, ${HERO_NAMES[heroClass]}`}
                data-testid={`hero-${heroClass}`}
                onClick={() => tap(hero)}
              />
            );
          })}
          {net && !net.view.end && <OnlineStatus view={net.view} />}
        </div>
        <button type="button" className="hg-nav hg-back" style={{ ...nav, left: NAV.edge }} aria-label="BACK" onClick={back} />
        <button
          type="button"
          className={`hg-nav hg-next${(net ? net.view.signed : chosen) ? " ready" : ""}`}
          style={{ ...nav, width: NAV.deployWidth * fit.scale, right: NAV.edge }}
          aria-label="DEPLOY"
          disabled={!chosen}
          onClick={() => (net ? net.toggleSigned() : chosen && onStart(HERO_OF[chosen]))}
        />
        {net?.view.end && net.view.end !== "started" && <OnlineEnd end={net.view.end} onMenu={back} />}
      </section>
    </>
  );
}
