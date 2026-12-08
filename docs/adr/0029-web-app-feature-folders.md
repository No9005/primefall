# Feature folders in the web app

`apps/web/src` is split into one folder per feature area. A file lives in the folder of the area it belongs to.

## Context

The web app grew to over 200 files in one flat folder: 121 product files, 82 tests and 11 style sheets. The import graph has clear areas (the title and the Contract Terminal, the hangar, the intro, the end screen, the planning HUD, the board, audio, the stage), but the layout did not show them. An agent looking for the code of one area had to search the whole folder, and 34 modules used by a single other module sat among all the rest.

## Decision

| Folder | What lives there |
|---|---|
| `src/` (root) | The entry (`main.tsx`, `App.tsx`, `styles.css`), app-wide helpers (`input-mode.tsx`, `debug-log.ts`) and the checks that span every screen (touch targets, text legibility, archive paths, app shell, the boundaries of the entry points) with their allowlists and `css-rules.ts` |
| `match/` | The running match outside the screens: the Seat View for the screens (`match-view.ts`), the local, remote and online hosts, saving and resuming, the AI planner and its Worker |
| `title/` | The title screen and the Contract Terminal |
| `hangar/` | The Hero Select (offline and online) and the hangar scene |
| `intro/` | The Notstrom Intro and the fog wipe |
| `end/` | The end screen and the end doors |
| `planning/` | The planning screen and its HUD: the Hand, the Queue, the piles, Commit, the card pull and drop, what the board shows (`planning-display.ts`), the Prime Zone readouts |
| `board/` | The board scene: terrain, Cover, fog, the camera, planned and resolved lines, effects, the playback of the Resolution |
| `heroes/` | The Hero figures and their clips, used by the board and the hangar |
| `cards/` | The designed card, its art, its text and the keyword popup |
| `audio/` | `GameAudio`, the manifests, the mix, the cues and the music |
| `stage/` | The one PixiJS stage (ADR 0026), its layer, its fit, the atlases and the loading progress |

Rules:

1. **A new file goes into the folder of the feature it serves.** A module that several areas use stays in the area that owns what it means (the Hero clips in `heroes/`, the board layout in `board/`), not in a general-purpose folder.
2. **A test stays next to its module.** A check that spans every screen lives at the root.
3. **Relative imports, no index files.** A module imports another by its path (`../board/board-layout`). A folder has no barrel `index.ts`, which would add a file and hide where the code is.
4. **Folders are not nested further** until a folder is itself hard to read. Then it splits into sub-folders by the same rule.

## Consequences

- An agent finds an area by its folder name and reads only that folder.
- `planning/` and `board/` import each other: they are the two halves of the match screen. `planning/` derives what the board shows, and the board uses planning helpers (drop places, the free board area). Where exactly the line between them runs, and which modules other folders may import, is the subject of the lint rule in issue #593.
- Paths in documents changed with the move. A document names a web file by its path under `apps/web/src/<folder>/`.
