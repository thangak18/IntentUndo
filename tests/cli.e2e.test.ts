import { afterEach, describe, expect, it } from "vitest";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";

const run = promisify(execFile); const roots: string[] = [];
afterEach(async () => { await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true }))); });

describe("CLI end to end", () => {
  it("runs init, begin, end, list, inspect, impact, dry-run, and audit verification", async () => {
    const root = await mkdtemp(resolve(tmpdir(), "intentundo-cli-")); roots.push(root); await mkdir(resolve(root, "src"));
    await writeFile(resolve(root, "package.json"), JSON.stringify({ name: "cli-fixture", scripts: {} })); await writeFile(resolve(root, "src/base.ts"), "export const base = true;\n");
    const cli = resolve(process.cwd(), "packages/cli/dist/index.js"); const command = (...args: string[]) => run(process.execPath, [cli, "--cwd", root, ...args], { env: { ...process.env, NODE_NO_WARNINGS: "1" } });
    expect((await command("init")).stdout).toContain("Initialized"); expect((await command("begin", "Add feature", "--agent", "e2e")).stdout).toContain("I-001");
    await writeFile(resolve(root, "src/feature.ts"), "export function feature() { return 42; }\n");
    expect((await command("end")).stdout).toContain("1 operation"); expect((await command("list")).stdout).toContain("Add feature"); expect((await command("inspect", "I-001")).stdout).toContain("src/feature.ts");
    expect((await command("impact", "I-001", "--format", "html")).stdout).toContain("SELECTIVE_REMOVE");
    expect((await command("remove", "I-001", "--dry-run")).stdout).toContain("candidate");
    expect((await command("audit", "--verify")).stdout).toContain("valid");
  });
});
