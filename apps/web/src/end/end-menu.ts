// The two menu rows of the end screens in the 960 x 444 design frame (the pictures are drawn at 640 x 296 and shown 1.5 times: docs/design/end-screen/tools/
// make-end-art.py). Reference: "Play Again" is the big row with the red pill, "Menu" the small one below it, and the red light streak runs through the
// highlighted row. The gap between the title and the first row is larger than the one between the rows.

import { STAGE } from "../title/title-menu";

export interface EndSlot {
  /** The area a press counts for, and the height of the row's picture inside it (centred). Design pixels. */
  top: number;
  height: number;
  art: number;
}

/** Play Again: the picture is 40 of the 296 rows high (60 design px) and centred at row 110; Menu: 28 rows (42 design px) at row 146. A press is 50 design px high at least (44 px on a phone of 844 x 390). */
export const END_SLOTS: readonly [EndSlot, EndSlot] = [
  { top: 135, height: 60, art: 60 },
  { top: 194, height: 50, art: 42 },
];

/** The red light streak runs through the middle of the highlighted row (6 design px high). */
export function endStreakTop(slot: EndSlot): number {
  return slot.top + slot.height / 2 - 3;
}

export const percentOfFrame = (y: number): string => `${(y / STAGE.height) * 100}%`;
