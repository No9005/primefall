import js from "@eslint/js";
import globals from "globals";
import tseslint from "typescript-eslint";

// Browser-only globals the rules package must never touch (ADR 0017: pure, no browser APIs).
const browserGlobals = ["window", "document", "navigator", "localStorage", "sessionStorage", "indexedDB", "fetch", "requestAnimationFrame", "setTimeout", "setInterval"];

const SERVER_ENTRY_IMPORTS = { group: ["game-core/server", "game-core/server/*"], message: "apps/web must not import the server entry point (ADR 0017)." };

// Inside game-core, dependencies point one way: rules <- simulation <- host and ai (ADR 0030). No folder imports an entry point.
const GAME_CORE_LAYERS = { rules: ["simulation", "host", "ai"], simulation: ["host", "ai"], ai: ["host"], host: [] };
const ENTRY_POINTS = ["../index", "../server", "../local-host", "../ai-entry"];
const layerRules = Object.entries(GAME_CORE_LAYERS).map(([layer, above]) => ({
  files: [`packages/game-core/src/${layer}/**/*.ts`],
  ignores: ["**/*.test.ts"],
  rules: {
    "no-restricted-imports": [
      "error",
      {
        paths: ENTRY_POINTS.map((name) => ({ name, message: "A game-core module must not import an entry point of its own package (ADR 0030)." })),
        patterns: above.map((folder) => ({ group: [`**/${folder}/*`], message: `game-core/${layer} must not import game-core/${folder}: rules <- simulation <- host and ai (ADR 0030).` })),
      },
    ],
  },
}));

export default tseslint.config(
  { ignores: ["**/dist/**", "**/node_modules/**", "docs/**", ".claude/**", ".scratch/**"] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  { files: ["**/*.{ts,tsx}"], languageOptions: { globals: globals.browser } },
  {
    // Compare against enum members, never string literals (project rule in CLAUDE.md).
    files: ["packages/**/*.ts", "apps/**/*.{ts,tsx}", "tools/**/*.ts"],
    languageOptions: { parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname } },
    rules: { "@typescript-eslint/no-unsafe-enum-comparison": "error" },
  },
  {
    // Leftover scratch work in tests is caught by lint, not by the reviewer (CODING_STANDARDS.md).
    files: ["**/*.test.{ts,tsx}"],
    rules: {
      "no-console": "error",
      "no-restricted-syntax": [
        "error",
        {
          selector: "CallExpression[callee.object.name=/^(describe|it|test)$/][callee.property.name=/^(only|skip)$/]",
          message: "Do not commit .only or .skip tests.",
        },
      ],
    },
  },
  {
    // Readability rules for product code (CODING_STANDARDS.md, "Readability"): errors, with the same thresholds everywhere (#494).
    // Tests are excluded.
    files: ["**/*.{ts,tsx}"],
    ignores: ["**/*.test.{ts,tsx}", "apps/web/e2e/**"],
    rules: {
      "no-nested-ternary": "error",
      complexity: ["error", 15],
      "max-depth": ["error", 4],
      "max-params": ["error", 5],
      "max-lines-per-function": ["error", { max: 80, skipBlankLines: true, skipComments: true }],
      "max-statements": ["error", 30],
    },
  },
  { files: ["*.js", "**/*.config.ts"], languageOptions: { globals: globals.node } },
  {
    // game-core is deterministic and pure: no browser APIs, no Math.random (use the seeded PRNG).
    files: ["packages/game-core/**/*.ts"],
    languageOptions: { globals: Object.fromEntries(browserGlobals.map((g) => [g, "off"])) },
    rules: {
      "no-restricted-globals": ["error", ...browserGlobals.map((name) => ({ name, message: "game-core must not use browser APIs (ADR 0017)." }))],
      "no-restricted-properties": ["error", { object: "Math", property: "random", message: "Use the seeded PRNG in the Match State (ADR 0017)." }],
    },
  },
  {
    // The entry points of game-core list what crosses them by name: `export *` would let every helper of a module through.
    files: ["packages/game-core/src/index.ts", "packages/game-core/src/server.ts", "packages/game-core/src/local-host.ts", "packages/game-core/src/ai-entry.ts"],
    rules: {
      "no-restricted-syntax": ["error", { selector: "ExportAllDeclaration", message: "An entry point of game-core lists its exports by name (ADR 0017): no `export *`." }],
    },
  },
  ...layerRules,
  {
    // apps/web may only use the shared and local-host entry points, never the server simulation. Tests run in Node and
    // never ship: they may build a Match State with the real rules, like the screenshot tool.
    files: ["apps/web/**/*.{ts,tsx}"],
    ignores: ["**/*.test.{ts,tsx}"],
    rules: {
      "no-restricted-imports": ["error", { patterns: [SERVER_ENTRY_IMPORTS] }],
    },
  },
  {
    // The board draws what the planning screen hands it (board/board-display.ts) and knows nothing of that screen (ADR 0029).
    files: ["apps/web/src/board/**/*.{ts,tsx}"],
    ignores: ["**/*.test.{ts,tsx}"],
    rules: {
      "no-restricted-imports": ["error", { patterns: [SERVER_ENTRY_IMPORTS, { group: ["**/planning/*"], message: "The board must not import the planning screen; planning hands it a BoardDisplay (ADR 0029)." }] }],
    },
  },
  {
    // The protocol is shared by the web app and the server: transport-neutral, no server simulation, no browser or Node APIs (ADR 0028).
    files: ["packages/protocol/**/*.ts"],
    languageOptions: { globals: Object.fromEntries(browserGlobals.map((g) => [g, "off"])) },
    rules: {
      "no-restricted-globals": ["error", ...browserGlobals.map((name) => ({ name, message: "The protocol package must not use browser APIs (ADR 0028)." }))],
      "no-restricted-imports": ["error", { patterns: [{ group: ["game-core/server", "game-core/server/*", "node:*"], message: "The protocol package must not import the server simulation or Node APIs (ADR 0028)." }] }],
    },
  },
  {
    // One PixiJS Application for the whole app (ADR 0026, rule 1): only the stage creates it.
    files: ["apps/web/**/*.{ts,tsx}"],
    ignores: ["**/*.test.{ts,tsx}", "apps/web/src/stage/stage.ts"],
    rules: {
      "no-restricted-syntax": ["error", { selector: "NewExpression[callee.name='Application']", message: "Do not create a PixiJS Application; request a scene from the stage (ADR 0026, rule 1)." }],
    },
  },
  {
    // The screenshot tool runs in Node, never ships to the browser, and builds Match States with the real rules (apps/web/scripts/scenarios.ts).
    files: ["apps/web/scripts/**/*.ts"],
    rules: { "no-restricted-imports": "off" },
  },
);
