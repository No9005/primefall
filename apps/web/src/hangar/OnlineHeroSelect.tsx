import type { HeroClass } from "game-core";
import { ClientMessageType } from "protocol";
import { useEffect, useState } from "react";
import { ONLINE_SELECT_TEXT, onlineSelectView, type OnlineSelectView, type SelectEnd } from "./online-hero-select";
import type { RemoteHost } from "../match/remote-host";
import "./online-hero-select.css";

// The part of the Hero Select that only an online contract has (issue #562): the line of status and the end of the screen.
// It sits in the frame of the hangar screen (HeroSelectScreen.tsx); what to show is decided in online-hero-select.ts.

export interface OnlineSelect {
  view: OnlineSelectView;
  /** The player chose a Hero: the server takes back a signature that stood. */
  pick: (heroClass: HeroClass) => void;
  /** DEPLOY: signs, or takes the signature back. */
  toggleSigned: () => void;
  /** BACK: leaves the contract. */
  leave: () => void;
}

/** The online host mirrored into React, and the three things the player can do over it; `undefined` for an offline Hero Select. */
export function useOnlineSelect(host: RemoteHost | undefined): OnlineSelect | undefined {
  const [view, setView] = useState(() => (host ? onlineSelectView(host.snapshot()) : undefined));
  useEffect(() => {
    if (!host) return;
    setView(onlineSelectView(host.snapshot()));
    return host.subscribe((snapshot) => setView(onlineSelectView(snapshot)));
  }, [host]);
  if (!host || !view) return undefined;
  return {
    view,
    pick: (heroClass) => host.send({ type: ClientMessageType.PickHero, heroClass }),
    toggleSigned: () => host.send({ type: ClientMessageType.Ready, ready: !view.signed }),
    leave: () => {
      host.send({ type: ClientMessageType.Leave });
      host.close();
    },
  };
}

export function OnlineStatus({ view }: { view: OnlineSelectView }) {
  return (
    <p className="os-status" role="status" data-testid="online-status">
      {view.status}
    </p>
  );
}

const END_TEXT: Record<Exclude<SelectEnd, "started">, string> = {
  aborted: ONLINE_SELECT_TEXT.aborted,
  lost: ONLINE_SELECT_TEXT.lost,
};

/** The screen is over: the line says why, and the menu is the way out. */
export function OnlineEnd({ end, onMenu }: { end: Exclude<SelectEnd, "started">; onMenu: () => void }) {
  return (
    <div className="os-end" role="alertdialog" aria-label={END_TEXT[end]} data-testid="online-end" data-end={end}>
      <p>{END_TEXT[end]}</p>
      <button type="button" className="os-menu" onClick={onMenu}>
        {ONLINE_SELECT_TEXT.menu}
      </button>
    </div>
  );
}
