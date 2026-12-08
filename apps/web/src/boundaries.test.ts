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
    const messages = await lint("packages/game-core/src/index.ts", 'export * from "./host";\n');
    expect(messages.some((m) => m.includes("lists its exports by name"))).toBe(true);
    expect(await lint("packages/game-core/src/index.ts", 'export { SquadId } from "./host";\n')).toEqual([]);
  });

  it("forbids browser APIs and Math.random inside game-core", async () => {
    const messages = await lint("packages/game-core/src/bad.ts", "export const a = window.innerWidth;\nexport const b = Math.random();\n");
    expect(messages.some((m) => m.includes("browser APIs"))).toBe(true);
    expect(messages.some((m) => m.includes("seeded PRNG"))).toBe(true);
  });
});
