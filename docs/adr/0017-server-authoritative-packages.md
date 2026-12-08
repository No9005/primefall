# Server-Authoritative Match Host and Package Boundary

> **Update:** ADR 0028 replaces Colyseus with Cloudflare Durable Objects and makes the host interface Seat-based: one plan per Seat, combined into the Squad Plan by the host. Where this record says a human Squad submits a plan or has empty queues, read it per Seat (a Seat without a plan waits). The package boundary and the information rules below stay.

Only a Match Host computes the outcome of a match. The client sends Squad Plans and renders what it receives; it never runs `resolveRound` and never sees the full Match State. The full Match State (seed, PRNG state, Deck order, Hands, Ghost memory) exists only inside the host, so a client cannot predict draws or read hidden enemy information.

The repository is an npm-workspaces monorepo: `packages/game-core` (rules, simulation, AI, card, Hero and Notstrom Map data) and `apps/web` (Vite, React, PixiJS); a later `apps/server` hosts `game-core` in a Cloudflare Worker (ADR 0028). `game-core` has four entry points: `game-core` (types for the Squad and Seat View, plans and events, `validatePlan`, movement, card and map definitions for display), `game-core/server` (the Seat-level Match Host `createSeatHost` and the full simulation: Match State, `createMatch`, `startRound`, `resolveRound`, `buildSquadView`, `getSquadEvents`, `planSquad`), `game-core/local-host` (the offline match) and `game-core/ai` (`planSquad` for the planning Worker). The product code of `apps/web` may import every entry point but `game-core/server`; ESLint forbids that one there. Web tests run in Node and never ship: they may import `game-core/server` to build a Match State with the real rules. How the package is laid out inside is ADR 0030.

The offline prototype runs the host in the browser's main thread behind the same asynchronous interface (`submitPlan`, receiving the Seat View and events) a network host will use, so moving the host to a server changes no client code. The planning timer belongs to what runs the match (online the server's match room, ADR 0028), not to the Seat host: when the timer ends it tells the host to resolve the Round, and a human Seat that has not committed waits. Allied and enemy AI plan when the Round resolves.

## Information visible to a client

Own Hand always; own Deck and Exile as counts. For a Visible enemy Hero: position, Shield, and Deck, Discard and Exile counts. A Ghost shows the last seen values; an Unknown Hero shows nothing. Enemy Hands, Energy, queued actions, the seed and the PRNG state are never sent. Events reach a client only through `getSquadEvents`.

## Randomness

The only randomness is Deck shuffling (initial shuffle and Discard reshuffle). It uses a seeded PRNG whose state is part of the Match State, so consecutive shuffles differ and every match is reproducible from its seed and plans. The core never calls `Math.random()`.

## Considered Options

A client-side simulation shared with the server (as ADR 0012 originally implied) is simpler offline but would leak hidden information and force a rewrite for multiplayer. A single package with a lint rule is less setup, but a package boundary lets the server be deployed separately.
