// Many whole AI-versus-AI matches: too slow for `npm test`, so `npm run nightly` plays them (the nightly workflow).
// `npm test` plays one match (ai.test.ts); these seeds catch what shows only now and then: an illegal plan, a match that
// does not end, a side that wins nearly every match.

import { setImmediate } from "node:timers/promises";
import { expect, it } from "vitest";
import { playAiMatch } from "./self-play";
import { SquadId } from "../rules/squads";
import { ROUND_LIMIT } from "../rules/numbers";

// Sixteen seeds: with eight, a fair coin gives seven wins to one side in one run of thirty.
const SEEDS = Array.from({ length: 16 }, (_, i) => i + 1);

it("plays every match with legal plans to its end within the Round limit, and neither side wins nearly every match", async () => {
  const wins = { [SquadId.Left]: 0, [SquadId.Right]: 0 };
  for (const seed of SEEDS) {
    // The Squads take turns at yielding by Round parity, and every match follows the same early timeline, so the parity
    // of the Round of the first contest decides who wins it. Half of the seeds start one Round later to cancel that out.
    const { match, issues } = playAiMatch(seed, ROUND_LIMIT * 2, seed % 2 === 0 ? 1 : 2);
    expect({ seed, issues }).toEqual({ seed, issues: [] });
    expect({ seed, ended: match.result !== undefined, inLimit: match.round <= ROUND_LIMIT }).toEqual({ seed, ended: true, inLimit: true });
    if (match.result?.winner) wins[match.result.winner] += 1;
    // Lets the Vitest worker report between two long matches ("Timeout calling onTaskUpdate" otherwise).
    await setImmediate();
  }
  expect(Math.max(wins[SquadId.Left], wins[SquadId.Right])).toBeLessThanOrEqual(SEEDS.length - 3);
});
