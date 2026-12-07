import { type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { KeywordKind } from "./card-text";

// The popup that explains a keyword of a card text (issue 411). A mouse opens it by hovering the keyword; a finger by
// pressing and holding it. It stays open as long as the pointer stays on the keyword. The wording is GLOSSARY.md's.

interface KeywordExplanation {
  name: string;
  /** The small label at the top right: what kind of thing the keyword is. */
  label: string;
  text: string;
}

/** @internal Exported for its test. */
export const KEYWORD_EXPLANATIONS: Readonly<Record<KeywordKind, KeywordExplanation>> = {
  dmg: { name: "Damage", label: "Deck Damage", text: "Shield absorbs it first. What is left removes cards from the top of the target's Deck." },
  shield: { name: "Shield", label: "Round", text: "Absorbs damage this Round. It is gone before the next Round." },
  slow: { name: "Slow", label: "Status", text: "The next Move covers half the distance, rounded down. Lasts until the end of the next Resolution." },
  ghost: { name: "Ghost", label: "Intel", text: "The last known position of an enemy Hero you can no longer see, with the card counts last seen." },
  energy: { name: "Energy", label: "Resource", text: "Spent to play Attack and Utility cards. Made by pitching cards. Unused Energy expires at the end of the Round." },
  scrap: { name: "Scrap", label: "Hero state", text: "Tilly state: one of her cards destroyed Cover this Round. Her Scrap texts then work the stronger way until the end of the Round." },
  cover: { name: "Cover", label: "Terrain", text: "Against Range 2 or more, Full Cover blocks the attack and Half Cover reduces damage by 1. Range 1 ignores it." },
  marked: { name: "Marked", label: "Status", text: "Visible to the marking Squad. Every hit on a Marked Hero deals 1 more damage. Ends after the next Resolution." },
  hid: { name: "Hidden", label: "Hero state", text: "Concealed wherever it stands for two Resolutions. Ends when it attacks, takes damage or is Marked." },
};

/**
 * How long a finger must stay on a keyword before the popup opens.
 * @internal Exported for its test.
 */
export const HOLD_MS = 350;
/** A finger that moves farther than this (px) is dragging the card, not holding a keyword. */
const HOLD_MOVE_TOLERANCE = 10;
const POPUP_WIDTH = 260;
const GAP = 10;
const EDGE = 8;

/** @internal Exported for its test. */
export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

interface PopupPlacement {
  left: number;
  top: number;
  /** The popup sits above the keyword (otherwise below it). */
  above: boolean;
  /** Where the pointer arrow sits, in px from the popup's left edge. */
  arrowX: number;
}

/**
 * Above the keyword if it fits there, else below; kept inside the viewport, with the arrow pointing at the keyword.
 * @internal Exported for its test.
 */
export function popupPlacement(anchor: Box, popup: { width: number; height: number }, viewport: { width: number; height: number }): PopupPlacement {
  const centre = anchor.left + anchor.width / 2;
  const left = Math.min(Math.max(EDGE, centre - popup.width / 2), Math.max(EDGE, viewport.width - popup.width - EDGE));
  const above = anchor.top - popup.height - GAP >= EDGE || anchor.top + anchor.height + GAP + popup.height > viewport.height - EDGE;
  const top = above ? anchor.top - popup.height - GAP : anchor.top + anchor.height + GAP;
  return { left, top: Math.max(EDGE, top), above, arrowX: Math.min(Math.max(16, centre - left), popup.width - 16) };
}

// Placeholder shapes until the keywords get their own art (a separate ticket).
const ICONS: Readonly<Record<KeywordKind, ReactNode>> = {
  dmg: <path d="M8 1l2 5h5l-4 3 1.5 6L8 12l-4.5 3L5 9 1 6h5z" />,
  shield: <path d="M8 1l6 2v5c0 3.5-3 6-6 7-3-1-6-3.5-6-7V3z" />,
  slow: <path d="M3 2h10v2l-4 4 4 4v2H3v-2l4-4-4-4z" />,
  ghost: <path d="M8 1a5 5 0 015 5v9l-2-2-1.5 2L8 13l-1.5 2L5 13l-2 2V6a5 5 0 015-5z" />,
  energy: <path d="M9 1L3 9h4l-1 6 7-9H9z" />,
  scrap: <path d="M8 1l2 3 3-1-1 3 3 2-3 2 1 3-3-1-2 3-2-3-3 1 1-3-3-2 3-2-1-3 3 1z" />,
  cover: <path d="M1 14V7h3V4h3v3h2V4h3v3h3v7z" />,
  marked: <path d="M8 1v3M8 12v3M1 8h3M12 8h3M8 5a3 3 0 100 6 3 3 0 000-6z" stroke="currentColor" strokeWidth="1.6" fill="none" />,
  hid: <path d="M8 3C4 3 1.5 8 1.5 8S4 13 8 13s6.5-5 6.5-5S12 3 8 3zm0 2a3 3 0 110 6 3 3 0 010-6z" />,
};

function KeywordPopup({ kind, anchor }: { kind: KeywordKind; anchor: Box }) {
  const ref = useRef<HTMLDivElement>(null);
  const [placement, setPlacement] = useState<PopupPlacement | undefined>(undefined);
  const { name, label, text } = KEYWORD_EXPLANATIONS[kind];
  useLayoutEffect(() => {
    const size = ref.current;
    if (size) setPlacement(popupPlacement(anchor, { width: POPUP_WIDTH, height: size.offsetHeight }, { width: window.innerWidth, height: window.innerHeight }));
  }, [anchor, kind]);
  return createPortal(
    <div
      ref={ref}
      className={`kw-pop cd-${kind}${placement ? ` ${placement.above ? "above" : "below"}` : ""}`}
      data-testid="keyword-popup"
      role="tooltip"
      style={{ left: placement?.left, top: placement?.top, visibility: placement ? "visible" : "hidden", "--arrow-x": `${placement?.arrowX ?? 0}px` } as CSSProperties}
    >
      <div className="kw-box">
        <div className="kw-head">
          <span className="kw-ico"><svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">{ICONS[kind]}</svg></span>
          <span className="kw-name">{name}</span>
          <span className="kw-label">{label}</span>
        </div>
        <div className="kw-text">{text}</div>
      </div>
      <div className="kw-arrow" />
    </div>,
    document.body,
  );
}

interface Open {
  kind: KeywordKind;
  anchor: Box;
}

/** The pointer handlers of one keyword. Spread onto the keyword's element. */
export interface KeywordProps {
  "data-keyword": KeywordKind;
  onPointerEnter: (event: ReactPointerEvent<HTMLElement>) => void;
  onPointerLeave: (event: ReactPointerEvent<HTMLElement>) => void;
  onPointerDown: (event: ReactPointerEvent<HTMLElement>) => void;
  onPointerMove: (event: ReactPointerEvent<HTMLElement>) => void;
  onPointerUp: () => void;
  onPointerCancel: () => void;
  onContextMenu: (event: { preventDefault: () => void }) => void;
}

const boxOf = (element: HTMLElement): Box => {
  const { left, top, width, height } = element.getBoundingClientRect();
  return { left, top, width, height };
};

/**
 * Hover (mouse) or hold (finger, pen) on a keyword opens its popup; leaving or letting go closes it. The card's own
 * gestures keep running: a hold changes nothing, except that the click after a hold that opened the popup is swallowed.
 */
export function useKeywordPopup(): { popup: ReactNode; keywordProps: (kind: KeywordKind) => KeywordProps } {
  const [open, setOpen] = useState<Open | undefined>(undefined);
  const hold = useRef<{ timer: number; x: number; y: number } | undefined>(undefined);
  const openedByHold = useRef(false);

  const cancelHold = useCallback(() => {
    if (hold.current) window.clearTimeout(hold.current.timer);
    hold.current = undefined;
  }, []);
  const close = useCallback(() => {
    cancelHold();
    setOpen(undefined);
  }, [cancelHold]);
  useEffect(() => cancelHold, [cancelHold]);

  // The release that ends a hold would otherwise click whatever is under the finger (the card).
  const swallowNextClick = () => {
    const swallow = (event: Event) => event.stopPropagation();
    window.addEventListener("click", swallow, { capture: true, once: true });
    window.setTimeout(() => window.removeEventListener("click", swallow, { capture: true }), 400);
  };
  const release = () => {
    if (openedByHold.current) swallowNextClick();
    openedByHold.current = false;
    close();
  };

  const keywordProps = (kind: KeywordKind): KeywordProps => ({
    "data-keyword": kind,
    onPointerEnter: (event) => {
      if (event.pointerType === "mouse") setOpen({ kind, anchor: boxOf(event.currentTarget) });
    },
    onPointerLeave: (event) => {
      if (event.pointerType === "mouse") close();
    },
    onPointerDown: (event) => {
      if (event.pointerType === "mouse") return;
      const anchor = boxOf(event.currentTarget);
      cancelHold();
      hold.current = {
        x: event.clientX,
        y: event.clientY,
        timer: window.setTimeout(() => {
          hold.current = undefined;
          openedByHold.current = true;
          setOpen({ kind, anchor });
        }, HOLD_MS),
      };
    },
    onPointerMove: (event) => {
      const start = hold.current;
      // Moving before the popup opened is a drag of the card, not a hold.
      if (start && Math.hypot(event.clientX - start.x, event.clientY - start.y) > HOLD_MOVE_TOLERANCE) close();
    },
    onPointerUp: release,
    onPointerCancel: release,
    // A long press opens the browser's context menu on some devices.
    onContextMenu: (event) => event.preventDefault(),
  });

  return { popup: open ? <KeywordPopup kind={open.kind} anchor={open.anchor} /> : null, keywordProps };
}
