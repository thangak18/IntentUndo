import { existsSync } from "node:fs";
import { rm, unlink, writeFile, mkdir } from "node:fs/promises";
import { resolve, dirname } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { DependencyGraph, ImpactReport, IntentRecord, RepairPlan, Snapshot, Strategy, ValidationReport } from "./types.js";
import { Store } from "./store.js";
import { loadConfig, saveDefaultConfig } from "./config.js";
import { ChangeAnalyzer } from "./analyzer.js";
import { buildDependencyGraph, dependentsOf, impactFor } from "./graph.js";
import { createPlan } from "./patcher.js";
import { validatePlan } from "./validator.js";
import { writeImpactReport, writePlanReport } from "./reporter.js";
import { META_DIR, isoNow, readJson, shortId, snapshotHash, workspaceSnapshot, writeJson } from "./utils.js";
import { IntentUndoError, ExitCode } from "./errors.js";

export * from "./types.js";
export * from "./errors.js";
export { buildDependencyGraph, dependentsOf } from "./graph.js";

const execFileAsync = promisify(execFile);
interface ActiveTransaction { intentId: string; title: string; prompt: string; agent: string; sessionId: string; startedAt: string; baseGitHead: string | null; before: Snapshot; validationProfile: string }

export class IntentUndo {
  readonly store: Store;
  constructor(readonly root = process.cwd()) { this.store = new Store(resolve(root)); }

  async init(): Promise<void> {
    await this.store.initialize(); if (!existsSync(resolve(this.store.meta, "config.yml"))) await saveDefaultConfig(this.root);
    await this.store.appendAudit("init", undefined, { version: 1 });
  }

  async begin(title: string, options: { prompt?: string; agent?: string; sessionId?: string } = {}): Promise<IntentRecord> {
    await this.requireInitialized(); const activePath = resolve(this.store.meta, "transactions", "active.json");
    if (existsSync(activePath)) throw new IntentUndoError("An intent recording is already active", ExitCode.INVALID);
    const config = await loadConfig(this.root); const intentId = await this.store.nextIntentId();
    const before = await workspaceSnapshot(this.root, config.include, config.exclude, (content) => this.store.putObject(content));
    const transaction: ActiveTransaction = { intentId, title, prompt: options.prompt ?? title, agent: options.agent ?? "unknown", sessionId: options.sessionId ?? shortId("S"), startedAt: isoNow(), baseGitHead: await gitHead(this.root), before, validationProfile: config.validation.defaultProfile };
    await writeJson(activePath, transaction);
    const intent: IntentRecord = { version: 1, ...transaction, state: "RECORDING", operations: [] };
    await this.store.saveIntent(intent); await this.store.appendAudit("begin", intentId, { title, workspaceHash: snapshotHash(before) }); return intent;
  }

  async end(options: { validate?: boolean } = {}): Promise<IntentRecord> {
    await this.requireInitialized(); const activePath = resolve(this.store.meta, "transactions", "active.json");
    if (!existsSync(activePath)) throw new IntentUndoError("No intent recording is active", ExitCode.INVALID);
    const transaction = await readJson<ActiveTransaction>(activePath); const config = await loadConfig(this.root);
    const after = await workspaceSnapshot(this.root, config.include, config.exclude, (content) => this.store.putObject(content));
    const operations = await new ChangeAnalyzer(this.store).analyze(transaction.before, after);
    const record: IntentRecord = { version: 1, ...transaction, endedAt: isoNow(), after, operations, state: "RECORDED" };
    if (options.validate) record.validationBaseline = await this.validateWorkspace();
    await this.store.saveIntent(record); await unlink(activePath);
    await this.store.appendAudit("end", record.intentId, { operations: operations.length, changedFiles: operations.map((o) => o.path), validationPassed: record.validationBaseline?.passed }); return record;
  }

  async list(): Promise<IntentRecord[]> { await this.requireInitialized(); return this.store.listIntents(); }

  async inspect(id: string): Promise<{ intent: IntentRecord; graph: DependencyGraph; directDependents: string[]; transitiveDependents: string[] }> {
    const intent = await this.store.getIntent(id); const graph = buildDependencyGraph(await this.store.listIntents()); const deps = dependentsOf(graph, id); return { intent, graph, directDependents: deps.direct, transitiveDependents: deps.transitive };
  }

  async impact(id: string, format?: "json" | "html"): Promise<{ report: ImpactReport; path?: string }> {
    await this.requireInitialized(); const config = await loadConfig(this.root); const intents = await this.store.listIntents(); const target = await this.store.getIntent(id);
    const snapshot = await workspaceSnapshot(this.root, config.include, config.exclude); const report = impactFor(target, intents, buildDependencyGraph(intents), snapshotHash(snapshot));
    target.state = "ANALYZED"; await this.store.saveIntent(target); const path = format ? await writeImpactReport(this.store, report, format) : undefined;
    await this.store.appendAudit("impact", id, { risk: report.risk, directDependents: report.directDependents, report: path }); return { report, path };
  }

  async plan(id: string, strategy: Strategy, options: { issue?: string; preserveContracts?: string[]; cascade?: boolean } = {}): Promise<RepairPlan> {
    const { report } = await this.impact(id); const intents = await this.store.listIntents(); const target = await this.store.getIntent(id);
    const dependentIds = [...report.directDependents, ...report.transitiveDependents];
    if (strategy === "remove" && dependentIds.length) throw new IntentUndoError(`Intent ${id} has dependents: ${dependentIds.join(", ")}. Choose repair, migrate, or cascade.`, ExitCode.DEPENDENCY_CONFLICT);
    const cascade = strategy === "cascade" || options.cascade ? dependentIds.map((dependent) => intents.find((i) => i.intentId === dependent)!).filter(Boolean) : [];
    const plan = await createPlan({ store: this.store, target, cascade, strategy: strategy === "remove" && options.cascade ? "cascade" : strategy, issue: options.issue,
      preserveContracts: options.preserveContracts, risk: report.risk, score: report.score, workspaceHash: report.workspaceHash });
    const config = await loadConfig(this.root); const changedLines = plan.unifiedDiff.split("\n").filter((line) => /^[+-](?![+-])/.test(line)).length;
    if (plan.operations.length > config.maxFiles || changedLines > config.maxChangedLines) throw new IntentUndoError(`Candidate exceeds policy limit (${plan.operations.length}/${config.maxFiles} files, ${changedLines}/${config.maxChangedLines} changed lines)`, ExitCode.DEPENDENCY_CONFLICT);
    await this.store.savePlan(plan); target.state = "PLANNED"; await this.store.saveIntent(target); await writePlanReport(this.store, plan);
    await this.store.appendAudit("plan", plan.planId, { targetIntent: id, strategy: plan.strategy, operations: plan.operations.length, risk: plan.risk }); return plan;
  }

  async validate(planId: string): Promise<ValidationReport> {
    const plan = await this.store.getPlan(planId); await this.assertWorkspace(plan.workspaceHash); const report = await validatePlan(this.store, plan);
    plan.status = report.passed ? "VALIDATED" : "VALIDATION_FAILED"; await this.store.savePlan(plan); await this.store.saveValidation(planId, report); await writePlanReport(this.store, plan, report);
    await this.store.appendAudit("validate", planId, { passed: report.passed, gates: report.gates.map((g) => ({ command: g.command, status: g.status })) }); return report;
  }

  async apply(planId: string): Promise<{ runId: string; validation: ValidationReport }> {
    const plan = await this.store.getPlan(planId); await this.assertWorkspace(plan.workspaceHash);
    if (plan.risk === "HIGH") throw new IntentUndoError("HIGH risk plans are proposal-only and cannot be auto-applied", ExitCode.DEPENDENCY_CONFLICT);
    const validation = await validatePlan(this.store, plan);
    if (!validation.passed) { plan.status = "VALIDATION_FAILED"; await this.store.savePlan(plan); await this.store.saveValidation(planId, validation); await this.store.appendAudit("apply-rejected", planId, { reason: "validation-failed" }); throw new IntentUndoError("Validation failed; working tree was not changed", ExitCode.VALIDATION_FAILED); }
    const runId = shortId("R"); const rollback: Array<{ path: string; existed: boolean; hash?: string }> = [];
    for (const operation of plan.operations) {
      const full = resolve(this.root, operation.path); const existed = existsSync(full); rollback.push({ path: operation.path, existed, hash: existed ? await this.store.putObject(await import("node:fs/promises").then((fs) => fs.readFile(full))) : undefined });
    }
    await writeJson(resolve(this.store.meta, "runs", `${runId}-rollback.json`), { version: 1, runId, planId, preApplyWorkspaceHash: plan.workspaceHash, files: rollback });
    for (const operation of plan.operations) {
      const full = resolve(this.root, operation.path);
      if (operation.action === "delete") await rm(full, { force: true });
      else { await mkdir(dirname(full), { recursive: true }); await writeFile(full, await this.store.getObject(operation.contentHash!)); }
    }
    plan.status = "APPLIED"; await this.store.savePlan(plan); const target = await this.store.getIntent(plan.targetIntent); target.state = plan.strategy === "repair" || plan.strategy === "migrate" ? "SUPERSEDED" : "REMOVED"; await this.store.saveIntent(target);
    await this.store.saveValidation(runId, validation); await this.store.appendAudit("apply", runId, { planId, targetIntent: plan.targetIntent, operations: plan.operations.length }); return { runId, validation };
  }

  async rollback(runId: string): Promise<void> {
    const path = resolve(this.store.meta, "runs", `${runId}-rollback.json`); if (!existsSync(path)) throw new IntentUndoError(`Unknown rollback run: ${runId}`, ExitCode.INVALID);
    const data = await readJson<{ planId: string; files: Array<{ path: string; existed: boolean; hash?: string }> }>(path);
    for (const file of data.files) { const full = resolve(this.root, file.path); if (!file.existed) await rm(full, { force: true }); else { await mkdir(dirname(full), { recursive: true }); await writeFile(full, await this.store.getObject(file.hash!)); } }
    const plan = await this.store.getPlan(data.planId); plan.status = "ROLLED_BACK"; await this.store.savePlan(plan); await this.store.appendAudit("rollback", runId, { planId: data.planId });
  }

  async validateWorkspace(): Promise<ValidationReport> {
    const config = await loadConfig(this.root); const snapshot = await workspaceSnapshot(this.root, config.include, config.exclude); const plan: RepairPlan = { version: 1, planId: shortId("BASELINE"), targetIntent: "baseline", strategy: "repair", preserveContracts: [], createdAt: isoNow(), status: "PROPOSED", risk: "LOW", score: 0, workspaceHash: snapshotHash(snapshot), affectedIntents: [], operations: [], unifiedDiff: "" };
    return validatePlan(this.store, plan);
  }

  private async assertWorkspace(expected: string): Promise<void> { const config = await loadConfig(this.root); const actual = snapshotHash(await workspaceSnapshot(this.root, config.include, config.exclude)); if (actual !== expected) throw new IntentUndoError("Workspace changed after analysis; re-run impact/plan", ExitCode.WORKSPACE_MISMATCH); }
  private async requireInitialized(): Promise<void> { if (!existsSync(resolve(this.root, META_DIR, "config.yml"))) throw new IntentUndoError("Not initialized. Run `intentundo init` first.", ExitCode.INVALID); }
}

async function gitHead(root: string): Promise<string | null> { try { return (await execFileAsync("git", ["rev-parse", "HEAD"], { cwd: root })).stdout.trim(); } catch { return null; } }
