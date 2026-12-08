# Folders and layers in game-core

`packages/game-core/src` holds only the entry points of the package. Everything else lives in four folders, and dependencies between them point one way.

## Context

game-core grew to about 4,000 lines in one flat folder. Its four entry points (ADR 0017) sat among 20 modules, two generations of Match Host lived side by side, and file names did not say what was in them (`host.ts` held mostly views and events). An agent could not tell from the layout where the rules end and the host begins, or which module may use which (issue #598).

## Decision

| Folder | What lives there |
|---|---|
| `src/` (root) | The entry points only: `index.ts` (`game-core`), `server.ts`, `local-host.ts`, `ai-entry.ts` (`game-core/ai`). Each lists what crosses it by name. |
| `rules/` | What the rules are made of, without a running match: the numbers (`numbers.ts`), the cards, the Notstrom Map with the Grid and Line of Sight, the Squads and Seats, movement on the Grid |
| `simulation/` | The match: the Match State and a Round (`match.ts`), plans and their validation, the Resolution (moves, attacks, utility, scoring and victory, the perceived events), what a Squad sees, the events, and the views a Squad and a Seat get |
| `host/` | What runs a match for players: the Seat-level Match Host (ADR 0028), the offline match and the snapshot it is saved as |
| `ai/` | The AI planner, its model of the world it cannot see, and the AI-only matches the smoke, sim and balance runs play |

Rules:

1. **Dependencies point one way: `rules` ← `simulation` ← `host` and `ai`.** `host` may use `ai` (an AI Seat plans with it); `ai` never uses `host`. A lint rule in `eslint.config.js` checks it, and `apps/web/src/boundaries.test.ts` checks the lint rule.
2. **No module imports an entry point of its own package.** The entry points sit on top; they re-export, they hold no code.
3. **A test stays next to the module it tests.** A test may import from any folder: a rule test plays through the simulation seam (`createMatch → startRound → resolveRound → buildSeatView`), and some play the AI.
4. **Relative imports, no index files**, as in the web app (ADR 0029).

## Consequences

- The simulation seam is the one tests and hosts use; the host adds Seats, deadlines and the AI on top of it.
- A new rule that needs no running match goes into `rules/`; if it needs the Match State, it goes into `simulation/`.
- Paths in documents changed with the move. A document names a game-core file by its path under `packages/game-core/src/<folder>/`; older ADRs keep the flat paths of their time (`cards.ts` is now `rules/cards.ts`).
