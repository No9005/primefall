# The archive

The archive holds the originals the game does not load: the hangar strips, the Notstrom Intro sheets, and everything made for the music, voice lines and effects (plans, ids, every take, discarded ones too, loop and cut scripts). It is **not in this repo** (it was about 96 MB of the working tree); it lives in the repo [No9005/game-file-archive](https://github.com/No9005/game-file-archive) under `primefall/archive/`, next to the archive of Wacky.

**Reading `archive/...`.** Documents, skills and code in this repo still write its paths as `archive/<folder>/...` (for example `archive/audio-source/music/menu-theme/`). That always means the path inside `primefall/archive/` of game-file-archive. Its own `archive/README.md` lists the folders and who reads them.

## Finding it

- **Locally:** clone game-file-archive next to this repo, so that `../game-file-archive/primefall/archive` exists. Another place: set `PRIMEFALL_ARCHIVE` to the folder `primefall/archive` of the clone.
- **In a cloud session:** attach it with `add_repo` (`No9005/game-file-archive`) and clone it next to this repo, or set `PRIMEFALL_ARCHIVE` to its folder.
- Code finds it only through `apps/web/scripts/archive-root.mjs` (`archivePath("hangar/strips")`), which stops with this way of getting it when the archive is missing. Do not write the path again somewhere else.

## What needs it, and what happens without it

| Needs the archive | Without it |
|---|---|
| `npm run atlas -w apps/web` (and `-- --check`), `docs/design/notstrom-intro/tools/encode_video.mjs` | stops with the message that says where the archive must be |
| the tests that read strips or sheets (`scripts/atlas-packer.test.ts`, `src/hangar/hangar-select.test.ts`, `src/intro/notstrom-intro.test.ts`) and the test of the paths into the archive (`src/archive-paths.test.ts`) | skipped, so `npm test` and CI pass. **CI does not check the atlases against their strips**: run `npm run atlas -w apps/web -- --check` with the archive present when you change a strip, an atlas or the packer |
| the game, the build, every other test | works: nothing the player sees reads the archive |

Tools in the archive that write into this repo (`archive/hangar/tools/*.py`, `archive/audio-source/voice-sfx/build_ship_hum.py`) find it as the sibling `../primefall`, or at `PRIMEFALL_REPO`.

## Changing the archive

Archive every generation, used or not (`docs/agents/working-agreements.md`). The archive is a separate repo, so such a change is a **separate branch and pull request in game-file-archive**, next to the pull request here that wires the final file in. Name the archive branch in the description of this pull request. Never leave a take only in this repo's working tree: it is not in the archive until it is committed there.
