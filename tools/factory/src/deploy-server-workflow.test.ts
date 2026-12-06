import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// The deploy workflow must never deploy on every push or on a pull request: only on a push to main that changes what the
// server is built from, or by hand. The file is read as text (the repository has no YAML dependency of its own).
const workflow = readFileSync(path.join(import.meta.dirname, "..", "..", "..", ".github", "workflows", "deploy-server.yml"), "utf8");

/** The lines of the top-level `on:` block, up to the next top-level key. */
const triggerBlock = (): string[] => {
  const lines = workflow.split("\n");
  const start = lines.findIndex((line) => line === "on:");
  const end = lines.findIndex((line, index) => index > start && /^\S/.test(line));
  return lines.slice(start + 1, end);
};

describe("deploy-server workflow", () => {
  it("has exactly the triggers push and workflow_dispatch", () => {
    const triggers = triggerBlock()
      .filter((line) => /^ {2}\S/.test(line))
      .map((line) => line.trim().replace(/:$/, ""));
    expect(triggers).toEqual(["push", "workflow_dispatch"]);
  });

  it("deploys a push to main only for the paths the server is built from", () => {
    const block = triggerBlock().join("\n");
    expect(block).toContain("branches: [main]");
    const paths = triggerBlock()
      .filter((line) => /^ {6}- /.test(line))
      .map((line) => line.replace(/^ {6}- /, ""));
    expect(paths).toEqual(["apps/server/**", "packages/protocol/**", "packages/game-core/**", "package.json", "package-lock.json", ".github/workflows/deploy-server.yml"]);
  });

  it("lets a manual run pick the ref, default main", () => {
    const block = triggerBlock().join("\n");
    expect(block).toMatch(/ref:\n\s+description: .*\n\s+default: main\n\s+required: true/);
  });

  it("never cancels a running deploy and only reads the repository", () => {
    expect(workflow).toMatch(/concurrency:\n {2}group: deploy-server\n {2}cancel-in-progress: false/);
    expect(workflow).toMatch(/permissions:\n {2}contents: read\n/);
  });

  it("checks both secrets before it checks out or installs anything", () => {
    const check = workflow.indexOf("Check the Cloudflare secrets");
    expect(check).toBeGreaterThan(-1);
    expect(workflow).toContain("for name in CLOUDFLARE_API_TOKEN CLOUDFLARE_ACCOUNT_ID");
    expect(check).toBeLessThan(workflow.indexOf("actions/checkout"));
    expect(check).toBeLessThan(workflow.indexOf("npm ci"));
  });

  it("passes the optional ALLOWED_ORIGINS variable to the deploy only when it is set", () => {
    expect(workflow).toContain("ALLOWED_ORIGINS: ${{ vars.ALLOWED_ORIGINS }}");
    expect(workflow).toContain('if [ -n "$ALLOWED_ORIGINS" ]; then');
    expect(workflow).toContain('npm run deploy -- --var "ALLOWED_ORIGINS:$ALLOWED_ORIGINS"');
  });
});
