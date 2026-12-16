# Exhaustion in the middle of a Resolution

A Hero whose Deck and Discard run out during a Resolution still finishes its committed Queue. It is Exhausted, and falls, at the end of the Resolution. We do not cancel its remaining Ticks the moment its last card goes.

## Why this is out of scope

- **Both Squads commit before anyone acts (ADR 0006).** Planning is simultaneous and hidden, and the Resolution plays out what was committed. A Hero that is Exhausted in Tick 1 and stops acting would make a plan stop meaning what was committed, and it would make the order of Ticks decide what a Hero is allowed to do.
- **Focus fire would become much stronger.** Emptying a Deck early would also take away the Hero's later Ticks, not only its future Rounds. That shifts the balance of the whole game and would need its own ADR that replaces ADR 0006.
- **The glossary defines it at the end.** _Exhaustion_ is the state of a Hero with no card left in its Deck and Discard at the end of a Resolution.
- **The feeling it reports is real but has another answer.** A new player reads "acts after it is out of cards" as a bug. That is a matter of explaining the rule (see #623), not of changing it.

## What would change this

A new ADR that replaces ADR 0006, with a balance check of the focus-fire plan (`npm run balance`).

## Prior requests

- #617: "Units do action even if they died"
