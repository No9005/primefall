# The sounds of the end screens

Made for issue #521 (Victory, Defeat and Draw screens): the neutral voice lines for a **Draw** (the Victory and Defeat lines already exist in the Hero folders) and the **hangar doors** of the transition from the map to an end screen (closing with a slam, opening).

| What | Where |
|---|---|
| The audio of every take, lossless (WAV, 24 kHz, 16 bit; voice mono, effects stereo) | `raw/` |
| The exact prompts, voices, settings, ids, costs, measurements and verdicts | `PROMPTS.md` |
| The request and the answer's headers of each take | `api/<take>.json`, `api/measurements.json` |
| The script that made them (one call per take, no retry) | `gen_end_screen.py` |
| The script that cuts and levels the picks into the game | `export_end_screen.py` |

Total cost: **304 credits** (voice 216: Max 63, Tilly 111, Kit 42; doors 88).

**Status: the picks are cut and in the game** (Max a, Tilly b, Kit a; doors closing A and opening A), see the end of `PROMPTS.md`. `export_end_screen.py` makes the game files from `raw/`.