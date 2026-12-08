import { ESLint } from "eslint";
import path from "node:path";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(__dirname, "../../..");

async function lint(filePath: string, code: string) {
  // The snippets are not real project files, so the type-aware enum rule cannot run on them.
  const eslint = new ESLint({
    cwd: repoRoot,
    overrideConfig: { languageOptions: { parserOptions: { projectService: false } }, rules: { "@typescript-eslint/no-unsafe-enum-comparison": "off" } },
  });
  const [result] = await eslint.lintText(code, { filePath: path.join(repoRoot, filePath) });
  return result?.messages.map((m) => m.message) ?? [];
}

describe("package boundaries (ADR 0017)", () => {
  it("forbids apps/web from importing the server entry point", async () => {
    const messages = await lint("apps/web/src/leak.ts", 'import { createSeatHost } from "game-core/server";\nconsole.log(createSeatHost);\n');
    expect(messages.some((m) => m.includes("must not import the server entry point"))).toBe(true);
  });

  it("allows apps/web to import the shared and local-host entry points", async () => {
    const messages = await lint("apps/web/src/ok.ts", 'import { SquadId } from "game-core";\nimport { createLocalSeatMatch } from "game-core/local-host";\nconsole.log(SquadId, createLocalSeatMatch);\n');
    expect(messages).toEqual([]);
  });

  it("forbids the board from importing the planning screen (ADR 0029)", async () => {
    const messages = await lint("apps/web/src/board/leak.ts", 'import { freeBoardArea } from "../planning/hud-layout";\nconsole.log(freeBoardArea);\n');
    expect(messages.some((m) => m.includes("must not import the planning screen"))).toBe(true);
  });

  it("forbids `export *` in the entry points of game-core, so what crosses them is listed by name", async () => {
    const messages = await lint("packages/game-core/src/index.ts", 'export * from "./rules/squads";\n');
    expect(messages.some((m) => m.includes("lists its exports by name"))).toBe(true);
    expect(await lint("packages/game-core/src/index.ts", 'export { SquadId } from "./rules/squads";\n')).toEqual([]);
  });

  it("forbids browser APIs and Math.random inside game-core", async () => {
    const messages = await lint("packages/game-core/src/bad.ts", "export const a = window.innerWidth;\nexport const b = Math.random();\n");
    expect(messages.some((m) => m.includes("browser APIs"))).toBe(true);
    expect(messages.some((m) => m.includes("seeded PRNG"))).toBe(true);
  });
});

describe("the folders of game-core (ADR 0030)", () => {
  const importing = (from: string) => `import { x } from "${from}";\nexport const y = x;\n`;

  it.each([
    ["rules", "../simulation/match"],
    ["rules", "../host/seat-host"],
    ["rules", "../ai/planner"],
    ["simulation", "../host/seat-host"],
    ["simulation", "../ai/planner"],
    ["ai", "../host/seat-host"],
  ])("forbids %s from importing %s", async (layer, from) => {
    const messages = await lint(`packages/game-core/src/${layer}/leak.ts`, importing(from));
    expect(messages.some((m) => m.includes(`game-core/${layer} must not import`))).toBe(true);
  });

  it.each([
    ["simulation", "../rules/cards"],
    ["ai", "../simulation/match"],
    ["host", "../simulation/match"],
    ["host", "../ai/planner"],
  ])("allows %s to import %s", async (layer, from) => {
    expect(await lint(`packages/game-core/src/${layer}/ok.ts`, importing(from))).toEqual([]);
  });

  it("forbids a module from importing an entry point of its own package", async () => {
    const messages = await lint("packages/game-core/src/host/leak.ts", importing("../index"));
    expect(messages.some((m) => m.includes("must not import an entry point"))).toBe(true);
  });
});
