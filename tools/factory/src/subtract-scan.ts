// Signals for the "Subtract scan" workflow (docs/agents/software-factory.md): programs find the candidates for
// removable code and write one Markdown report; the read-only agent reads only the spots the report flags.
//   node tools/factory/src/subtract-scan.ts <report-file> [<vitest-json-dir>]
// Environment: GH_TOKEN, GITHUB_REPOSITORY (for the open `refactor` issues), GITHUB_STEP_SUMMARY (optional).
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

// Stricter than the lint limits (eslint.config.js), so the scan sees functions before lint fails them.
const STRICT_RULE_ARGS = [
  "complexity: [error, 12]",
  "max-lines-per-function: [error, { max: 65, skipBlankLines: true, skipComments: true }]",
  "max-statements: [error, 25]",
  "max-params: [error, 5]",
];
const STRICT_RULE_IDS = ["complexity", "max-lines-per-function", "max-statements", "max-params"];
const LARGE_FILES = 15;
const CHURN_FILES = 15;
const DUPLICATE_WINDOW = 8;
const SLOW_TEST_MS = 1000;

const isProductFile = (file: string): boolean =>
  /\.(ts|tsx)$/.test(file) && !/\.test\.(ts|tsx)$|(^|\/)e2e\/|(^|\/)(node_modules|dist|docs|\.scratch|\.claude)\//.test(file);

interface EslintFileResult {
  filePath: string;
  messages: { ruleId: string | null; line: number; message: string }[];
}
interface Flag {
  file: string;
  line: number;
  rule: string;
  message: string;
}

/** The messages of the strict rules from `eslint --format json`, in product files. */
export function strictFlags(results: EslintFileResult[], root: string): Flag[] {
  return results
    .flatMap((result) =>
      result.messages
        .filter((m) => m.ruleId !== null && STRICT_RULE_IDS.includes(m.ruleId))
        .map((m) => ({ file: path.relative(root, result.filePath), line: m.line, rule: m.ruleId ?? "", message: m.message })),
    )
    .filter((flag) => isProductFile(flag.file));
}

interface Duplicate {
  lines: number;
  places: { file: string; line: number }[];
}

/** Runs of at least `window` identical normalised lines (blank lines, comments and imports dropped) in two or more places. */
export function findDuplicates(files: Map<string, string>, window = DUPLICATE_WINDOW): Duplicate[] {
  const lines = new Map(
    [...files].map(([file, text]) => [
      file,
      text.split("\n").map((raw, i) => ({ text: raw.trim(), line: i + 1 })).filter((l) => l.text.length > 3 && !l.text.startsWith("//") && !l.text.startsWith("import ")),
    ]),
  );
  const groups = new Map<string, { file: string; index: number }[]>();
  for (const [file, list] of lines) {
    for (let index = 0; index + window <= list.length; index++) {
      const key = list.slice(index, index + window).map((l) => l.text).join("\n");
      groups.set(key, [...(groups.get(key) ?? []), { file, index }]);
    }
  }
  const overlapsItself = (g: { file: string; index: number }[]) => g.some((a, i) => g.some((b, j) => i < j && a.file === b.file && Math.abs(a.index - b.index) < window));
  const duplicateStarts = new Set<string>();
  const repeated = [...groups.values()].filter((g) => g.length > 1 && !overlapsItself(g));
  for (const g of repeated) for (const p of g) duplicateStarts.add(`${p.file}:${p.index}`);
  const found: Duplicate[] = [];
  for (const g of repeated) {
    const head = g[0];
    if (!head) continue;
    if (duplicateStarts.has(`${head.file}:${head.index - 1}`)) continue;
    let run = 0;
    while (duplicateStarts.has(`${head.file}:${head.index + run}`)) run++;
    found.push({ lines: run + window - 1, places: g.map((p) => ({ file: p.file, line: lines.get(p.file)?.[p.index]?.line ?? 0 })) });
  }
  return found.sort((a, b) => b.lines - a.lines);
}

/** The files with the most lines. */
export const largestFiles = (files: Map<string, string>, count = LARGE_FILES): [string, number][] =>
  [...files].map(([file, text]): [string, number] => [file, text.split("\n").length]).sort((a, b) => b[1] - a[1]).slice(0, count);

/** Product files by number of commits, from `git log --name-only --pretty=format:` output. */
export function churn(gitLog: string, count = CHURN_FILES): [string, number][] {
  const counts = new Map<string, number>();
  for (const file of gitLog.split("\n").map((l) => l.trim()).filter(isProductFile)) counts.set(file, (counts.get(file) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1]).slice(0, count);
}

interface VitestJson {
  testResults: { name: string; assertionResults: { fullName: string; duration?: number | null }[] }[];
}
interface SlowTest {
  file: string;
  name: string;
  ms: number;
}

/** Every test over 1 s, slowest first. */
export function slowTests(reports: VitestJson[], root: string): SlowTest[] {
  return reports
    .flatMap((r) => r.testResults.flatMap((f) => f.assertionResults.map((t) => ({ file: path.relative(root, f.name), name: t.fullName, ms: Math.round(t.duration ?? 0) }))))
    .filter((t) => t.ms > SLOW_TEST_MS)
    .sort((a, b) => b.ms - a.ms);
}

interface Signals {
  knip: string;
  flags: Flag[];
  duplicates: Duplicate[];
  large: [string, number][];
  churn: [string, number][];
  slow: SlowTest[];
  refactorIssues: { number: number; title: string }[];
}

const section = (title: string, rows: string[], empty: string) => `## ${title}\n\n${rows.length > 0 ? rows.join("\n") : `_${empty}_`}\n`;

export function formatReport(s: Signals): string {
  return [
    "# Subtract scan signals\n",
    section("knip", s.knip.trim() === "" ? [] : ["```", s.knip.trim(), "```"], "No findings."),
    section("Functions close to the lint limits (complexity ≥ 12, lines ≥ 65, statements ≥ 25, params = 5)", s.flags.map((f) => `- \`${f.file}:${f.line}\` ${f.rule}: ${f.message}`), "None."),
    section("Duplicated code", s.duplicates.map((d) => `- ${d.lines} lines: ${d.places.map((p) => `\`${p.file}:${p.line}\``).join(", ")}`), "None."),
    section(`Largest product files (top ${LARGE_FILES})`, s.large.map(([f, n]) => `- \`${f}\`: ${n} lines`), "No product files."),
    section("Churn (commits in the last 90 days)", s.churn.map(([f, n]) => `- \`${f}\`: ${n}`), "No changes."),
    section("Slow tests (over 1 s)", s.slow.map((t) => `- ${t.ms} ms \`${t.file}\`: ${t.name}`), "None."),
    section("Open `refactor` issues (do not file these again)", s.refactorIssues.map((i) => `- #${i.number} ${i.title}`), "None."),
  ].join("\n");
}

// ---- Collecting the signals (needs the repository, npm and gh) ----

function run(cmd: string, args: string[], allowFailure = false): string {
  try {
    return execFileSync(cmd, args, { encoding: "utf8", maxBuffer: 256 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] });
  } catch (error) {
    if (!allowFailure) throw error;
    const failed = error as { stdout?: string; stderr?: string };
    return `${failed.stdout ?? ""}${failed.stderr ?? ""}`;
  }
}

function testWorkspaces(root: string): string[] {
  return ["packages", "apps", "tools"]
    .flatMap((group) => readdirSync(path.join(root, group)).map((name) => path.join(group, name)))
    .filter((dir) => {
      const pkg = path.join(root, dir, "package.json");
      return existsSync(pkg) && "test" in ((JSON.parse(readFileSync(pkg, "utf8")) as { scripts?: Record<string, string> }).scripts ?? {});
    });
}

/** Runs every workspace's tests once with the Vitest JSON reporter. */
function collectSlowTests(root: string, outDir: string): SlowTest[] {
  mkdirSync(outDir, { recursive: true });
  const reports = testWorkspaces(root).flatMap((dir) => {
    const out = path.resolve(outDir, `${dir.replace(/\W/g, "-")}.json`);
    run("npm", ["run", "test", "-w", dir, "--", "--reporter=json", `--outputFile=${out}`], true);
    return existsSync(out) ? [JSON.parse(readFileSync(out, "utf8")) as VitestJson] : [];
  });
  return slowTests(reports, root);
}

function main(): void {
  const [reportFile = "subtract-signals.md", vitestDir = "vitest-json"] = process.argv.slice(2);
  const root = process.cwd();
  const files = new Map(run("git", ["ls-files"]).split("\n").filter(isProductFile).map((file) => [file, readFileSync(path.join(root, file), "utf8")]));
  const eslintArgs = STRICT_RULE_ARGS.flatMap((rule) => ["--rule", rule]);
  const signals: Signals = {
    knip: run("npx", ["knip", "--no-config-hints"], true),
    flags: strictFlags(JSON.parse(run("npx", ["eslint", ".", "--format", "json", ...eslintArgs], true)) as EslintFileResult[], root),
    duplicates: findDuplicates(files),
    large: largestFiles(files),
    churn: churn(run("git", ["log", "--since=90 days ago", "--name-only", "--pretty=format:"])),
    slow: collectSlowTests(root, vitestDir),
    refactorIssues: JSON.parse(run("gh", ["issue", "list", "--label", "refactor", "--state", "open", "--json", "number,title", "--limit", "100"])) as Signals["refactorIssues"],
  };
  const report = formatReport(signals);
  writeFileSync(reportFile, report);
  if (process.env.GITHUB_STEP_SUMMARY) writeFileSync(process.env.GITHUB_STEP_SUMMARY, report, { flag: "a" });
}

if (import.meta.main) main();
