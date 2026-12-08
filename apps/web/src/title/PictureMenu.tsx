import { useState } from "react";
import { type MenuSlot, percentY, streakTop } from "./title-menu";
import "./picture-menu.css";

/** One row of a picture menu: its pictures are `menu-<key>-off.png` and `menu-<key>-on.png`. */
export interface PictureMenuRow {
  key: string;
  label: string;
  testId: string;
  run: () => void;
}

/**
 * The menu of the start and end screens: rows of pictures over the scene, placed in the 960 x 444 design frame. The highlight (a red pill and a
 * light streak) rests on the first row until the pointer or the focus moves to another one.
 */
export function PictureMenu({ rows, slots, art }: { rows: readonly PictureMenuRow[]; slots: readonly MenuSlot[]; art: string }) {
  const [row, setRow] = useState(0);
  return (
    <>
      <div className="menu-streak" style={{ top: percentY(streakTop(slots[row] ?? slots[0]!)) }} aria-hidden="true" />
      {rows.map((entry, index) => {
        const slot = slots[index];
        if (!slot) return null;
        return (
          <button
            key={entry.key}
            type="button"
            className={index === row ? "menu-item sel" : "menu-item"}
            style={{ top: percentY(slot.top), height: percentY(slot.height), ["--art" as string]: `${(slot.art / slot.height) * 100}%` }}
            data-testid={entry.testId}
            aria-label={entry.label}
            onPointerEnter={() => setRow(index)}
            onFocus={() => setRow(index)}
            onClick={entry.run}
          >
            <img className="menu-off" src={`${art}menu-${entry.key}-off.png`} alt="" />
            <img className="menu-on" src={`${art}menu-${entry.key}-on.png`} alt="" />
          </button>
        );
      })}
    </>
  );
}
