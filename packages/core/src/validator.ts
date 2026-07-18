import { existsSync } from "node:fs";
import { cp, mkdir, mkdtemp, readFile, rm, symlink, writeFile, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, resolve } from "node:path";
import { spawn } from "node:child_process";
import type { RepairPlan, ValidationGate, ValidationReport } from "./types.js";
import { Store } from "./store.js";
import { loadConfig } from "./config.js";
import { isoNow } from "./utils.js";
import { IntentUndoError, ExitCode } from "./errors.js";
import { minimatch } from "minimatch";

export async function validatePlan(store: Store, plan: RepairPlan): Promise<ValidationReport> {
  const config = await loadConfig(store.root); const profile = config.validation.profiles[config.validation.defaultProfile];
  if (!profile) throw new IntentUndoError(`Unknown validation profile: ${config.validation.defaultProfile}`, ExitCode.INVALID);
  const disallowed = plan.operations.map((o) => o.path).filter((path) => !profile.allowedFiles.some((pattern) => pattern === "**" || minimatch(path, pattern)));
  if (disallowed.length) throw new IntentUndoError(`Candidate touches files outside validation allowlist: ${disallowed.join(", ")}`, ExitCode.INVALID);
  const temporary = await mkdtemp(resolve(tmpdir(), "intentundo-candidate-")); const startedAt = isoNow(); const gates: ValidationGate[] = [];
  try {
    await cp(store.root, temporary, { recursive: true, filter: (source) => !source.includes(`${resolve(store.root, ".git")}`) && !source.includes(`${resolve(store.root, ".intentundo")}`) && !source.includes(`${resolve(store.root, "node_modules")}`) });
    const nodeModules = resolve(store.root, "node_modules"); if (existsSync(nodeModules)) await symlink(nodeModules, resolve(temporary, "node_modules"), "dir");
    for (const operation of plan.operations) {
      const path = resolve(temporary, operation.path);
      if (operation.action === "delete") { if (existsSync(path)) await unlink(path); }
      else { await mkdir(dirname(path), { recursive: true }); await writeFile(path, await store.getObject(operation.contentHash!)); }
    }
    if (!profile.commands.length) gates.push({ name: "no-validation-commands", command: "", status: "SKIP", durationMs: 0, stdout: "", stderr: "" });
    for (const command of profile.commands) { const gate = await runGate(command, temporary, profile.timeoutMs); gates.push(gate); if (gate.status !== "PASS") break; }
    return { version: 1, passed: gates.every((g) => g.status === "PASS" || g.status === "SKIP"), startedAt, finishedAt: isoNow(), gates };
  } finally { await rm(temporary, { recursive: true, force: true }); }
}

async function runGate(command: string, cwd: string, timeoutMs: number): Promise<ValidationGate> {
  const started = Date.now(); return new Promise((resolveGate) => {
    const child = spawn(command, { cwd, shell: true, env: { PATH: process.env.PATH, CI: "1", NODE_ENV: "test", npm_config_offline: "true", npm_config_audit: "false", npm_config_fund: "false" }, stdio: ["ignore", "pipe", "pipe"], detached: process.platform !== "win32" });
    let stdout = ""; let stderr = ""; let timedOut = false;
    child.stdout.on("data", (data) => { stdout += String(data); }); child.stderr.on("data", (data) => { stderr += String(data); });
    const timer = setTimeout(() => { timedOut = true; if (process.platform !== "win32" && child.pid) { try { process.kill(-child.pid, "SIGKILL"); } catch { /* Process may already have exited. */ } } else child.kill("SIGKILL"); }, timeoutMs);
    child.on("close", (code) => { clearTimeout(timer); resolveGate({ name: command.split(/\s+/)[0] ?? "command", command, status: timedOut ? "TIMEOUT" : code === 0 ? "PASS" : "FAIL", exitCode: code ?? undefined, durationMs: Date.now() - started, stdout: stdout.slice(-20_000), stderr: stderr.slice(-20_000) }); });
    child.on("error", (error) => { clearTimeout(timer); resolveGate({ name: "spawn", command, status: "FAIL", durationMs: Date.now() - started, stdout, stderr: `${stderr}\n${error.message}` }); });
  });
}
