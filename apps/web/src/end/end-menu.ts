// The two menu rows of the end screens in the 960 x 444 design frame (the pictures are drawn at 640 x 296 and shown 1.5 times: docs/design/end-screen/tools/
// make-end-art.py). Reference: "Play Again" is the big row with the red pill, "Menu" the small one below it, and the red light streak runs through the
// highlighted row. The gap between the title and the first row is larger than the one between the rows.

import type { MenuSlot } from "../title/title-menu";

/** Play Again: the picture is 40 of the 296 rows high (60 design px) and centred at row 110; Menu: 28 rows (42 design px) at row 146. A press is 50 design px high at least (44 px on a phone of 844 x 390). */
export const END_SLOTS: readonly [MenuSlot, MenuSlot] = [
  { top: 135, height: 60, art: 60 },
  { top: 194, height: 50, art: 42 },
];
