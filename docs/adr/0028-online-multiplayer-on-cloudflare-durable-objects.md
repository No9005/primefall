# Online Multiplayer on Cloudflare Durable Objects

Online matches run in a separate Cloudflare Worker (`apps/server`) with one Durable Object per match room (the **Lobby**) and one global Durable Object for **Matchmaking**. The web app stays a static site on Vercel. The Lobby object holds the full Match State, runs `game-core/server` unchanged, saves the Match State as JSON in its own storage after every change, and uses alarms for the planning timer and for cleanup. There is no database and no account. This supersedes the Colyseus plan in ADR 0017 and the "no online play" scope of ADR 0012; ADR 0017's package boundary and trust boundary stay.

Wacky (`No9005/Wacky`) built the same shape and is the blueprint: a thin Worker routes to the object, the object's rules are a pure function `(state, event) → (state, outputs)` with time and randomness passed in, and a shared protocol package holds the message types.

## Decisions

- **Seats, not Squads, are the unit of control.** A match has six **Seats**, three per Squad, each controlling one Hero of any class (the same class may be chosen twice). A human or the AI takes a Seat; one to six humans can play. A match with a single human stays offline in the local host (ADR 0012); the server is for two or more humans. The AI takes the Heroes no human of its Squad chose. The host collects one plan per Seat, builds the Squad Plan from them and calls `resolveRound` unchanged.
- **The host interface is transport-neutral.** Message types and validation live in a protocol package with no Cloudflare code. The local host, the Durable Object and any later host (for example Colyseus) implement the same Seat-level interface, so switching hosts changes no client code and no rules.
- **Live play only.** The server owns the 60 s planning timer and sends an absolute deadline. The Resolution starts when every human Seat has committed or the timer ends; AI Seats commit at once. A Seat without a plan waits (its Hero queues Wait). The timer length is a per-room value so a long timer can be added later without a new design.
- **Takeover.** A Seat whose human missed two Rounds in a row, or who left, is played by the AI until the human hands in a plan again. A Lobby or match with no connected human for 10 minutes is deleted. There is no forfeit.
- **Identity.** No accounts. A human enters a name; the browser keeps a random Seat Token in `localStorage` as the only way back into a Seat. A lost token loses the Seat (the AI plays on): a fallback by Lobby ID and name would let a leaked link steal a Seat and its Hand.
- **Lobby and Matchmaking.** A **Lobby** is created by an invite link; its host fills Seats (also with AI Seats, for example 2 humans and 1 AI against 3 AI) and starts the match, and it stays open for a rematch. **Matchmaking** is a public waiting list: after a wait window (about 20 s) it starts a Lobby with everyone found (two to six), alternating the humans between the Squads, and the AI fills the rest. One waiting human is offered an offline match instead. No rating, replays or spectators yet.
- **Information.** A client gets only its Seat's view: own Hand, Energy and Queue; allied and enemy Heroes only as ADR 0017 lists for a Visible enemy (position, Shield, Deck, Discard and Exile counts), never an ally's Hand, Energy or Queue. Fog of War still applies per Squad. Teammates do not see each other's drafts during planning, so they must talk (as in Gloomhaven). A test must pin that no message or event reveals a hidden plan or card.
- **Fixed rules.** Classic mode on the Notstrom Map and a 60 s timer; no host settings yet.

## Considered Options

Colyseus (ADR 0017's plan) gives rooms, matchmaking and a client SDK, but needs an always-on Node host with running cost, keeps state in RAM (lost on deploy unless added), and its delta state sync fits per-Seat hidden views poorly. Durable Objects cost nothing while idle, persist state and timers themselves, and keep one language and one tested pure core; the price is building Lobby, Matchmaking and reconnect ourselves (Wacky is the template) and Cloudflare lock-in, which the neutral interface limits. Vercel Functions were rejected as in Wacky's ADR 0003: they are short-lived and stateless, so shared state would need an external store and polling.

## Consequences

- A new workspace `apps/server`, a Wrangler deploy and a protocol package; ESLint must still forbid `game-core/server` in `apps/web`.
- *Player Hero* is replaced by **Own Hero** (own ring colour; allied and enemy Heroes have their own); Hero Select becomes a choice per Seat. Code that assumes one Hero per class in a Squad must be checked.
- Risk, not yet checked against Cloudflare's current pricing pages: free-plan request limits and how WebSocket messages count under hibernation. Primefall sends one plan per Seat per Round, so the load should be low.
