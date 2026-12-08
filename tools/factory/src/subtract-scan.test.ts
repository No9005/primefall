import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { churn, findDuplicates, formatReport, largestFiles, slowTests, strictFlags } from "./subtract-scan.ts";

const block = (name: string) => Array.from({ length: 10 }, (_, i) => `const ${name}${i} = compute(${i}, "same");`).join("\n");

describe("subtract scan signals", () => {
  it("finds a block that repeats across files, once", () => {
    const files = new Map([
      ["a.ts", `// header\n${block("x")}\n`],
      ["b.ts", `const other = 1;\n${block("x")}\n`],
      ["c.ts", "const unique = 1;\n"],
    ]);
    const found = findDuplicates(files);
    expect(found).toHaveLength(1);
    expect(found[0]?.lines).toBe(10);
    expect(found[0]?.places).toEqual([{ file: "a.ts", line: 2 }, { file: "b.ts", line: 2 }]);
    expect(findDuplicates(new Map([["a.ts", block("y")]]))).toEqual([]);
  });

  it("keeps the strict rules in product files only", () => {
    const message = (ruleId: string | null) => ({ ruleId, line: 3, message: "too big" });
    const flags = strictFlags(
      [
        { filePath: "/r/src/a.ts", messages: [message("complexity"), message("no-console"), message(null)] },
        { filePath: "/r/src/a.test.ts", messages: [message("max-statements")] },
      ],
      "/r",
    );
    expect(flags).toEqual([{ file: "src/a.ts", line: 3, rule: "complexity", message: "too big" }]);
  });

  it("ranks the largest files and the most changed product files", () => {
    expect(largestFiles(new Map([["a.ts", "1\n2"], ["b.ts", "1\n2\n3"]]), 1)).toEqual([["b.ts", 3]]);
    expect(churn("a.ts\nb.ts\n\na.ts\nREADME.md\na.test.ts\n")).toEqual([["a.ts", 2], ["b.ts", 1]]);
  });

  it("lists only tests over one second, slowest first", () => {
    const report = { testResults: [{ name: "/r/x.test.ts", assertionResults: [{ fullName: "fast", duration: 999 }, { fullName: "slow", duration: 1500 }, { fullName: "slower", duration: 3000 }] }] };
    expect(slowTests([report], "/r")).toEqual([
      { file: "x.test.ts", name: "slower", ms: 3000 },
      { file: "x.test.ts", name: "slow", ms: 1500 },
    ]);
  });

  it("writes every section, with an empty case for each", () => {
    const empty = formatReport({ knip: "", flags: [], duplicates: [], large: [], churn: [], slow: [], refactorIssues: [] });
    const filled = formatReport({ knip: "Unused files (1)", flags: [{ file: "a.ts", line: 1, rule: "complexity", message: "m" }], duplicates: [{ lines: 9, places: [{ file: "a.ts", line: 1 }] }], large: [["a.ts", 5]], churn: [["a.ts", 2]], slow: [{ file: "t.ts", name: "n", ms: 2000 }], refactorIssues: [{ number: 7, title: "t" }] });
    expect(empty.match(/^## /gm)).toHaveLength(7);
    expect(empty.match(/^_.*_$/gm)).toHaveLength(7);
    expect(filled.match(/^_.*_$/gm)).toBeNull();
    expect(filled).toContain("#7 t");
  });
});

describe("subtract-scan workflow", () => {
  const workflow = readFileSync(path.join(import.meta.dirname, "..", "..", "..", "docs", "agents", "subtract-scan.workflow.yml"), "utf8");

  it("is started by hand only, by the owner, one at a time", () => {
    const on = workflow.slice(workflow.indexOf("\non:"), workflow.indexOf("\nconcurrency:"));
    expect(on).toContain("workflow_dispatch:");
    expect(on).not.toMatch(/schedule:|push:|pull_request/);
    expect(workflow).toContain("github.actor == github.repository_owner");
    expect(workflow).toMatch(/concurrency:\n {2}group: subtract-scan\n {2}cancel-in-progress: false/);
    expect(workflow).toMatch(/permissions:\n {2}contents: read\n {2}issues: write\n/);
  });

  it("gives the agent no tool that can change code", () => {
    const tools = /--allowedTools "([^"]*)"/.exec(workflow)?.[1];
    expect(tools).toBe("Read,Glob,Grep,Bash(gh issue list:*),Bash(gh issue create:*)");
  });
});
