#!/usr/bin/env node
import { Command } from "commander";
import pc from "picocolors";
import { IntentUndo, IntentUndoError, ExitCode, type IntentRecord, type ImpactReport, type RepairPlan } from "@intentundo/core";

const program = new Command().name("intentundo").description("Dependency-aware selective repair for AI-generated code").version("0.1.0").option("--cwd <path>", "workspace directory", process.cwd()).option("--json", "machine-readable output");
const app = () => new IntentUndo(program.opts().cwd);
const output = (value: unknown, human: () => string) => console.log(program.opts().json ? JSON.stringify(value, null, 2) : human());

program.command("init").description("Initialize local tracking metadata").action(async () => { await app().init(); output({ initialized: true }, () => pc.green("Initialized .intentundo")); });
program.command("begin").argument("<title>").option("--prompt <text>").option("--agent <name>", "agent identity", "unknown").option("--session <id>").action(async (title, options) => { const intent = await app().begin(title, { prompt: options.prompt, agent: options.agent, sessionId: options.session }); output(intent, () => pc.green(`Recording ${intent.intentId}: ${intent.title}`)); });
program.command("end").option("--validate").action(async (options) => { const intent = await app().end({ validate: options.validate }); output(intent, () => pc.green(`Recorded ${intent.intentId}: ${intent.operations.length} operation(s)`)); });
program.command("list").action(async () => { const intents = await app().list(); output(intents, () => tableIntents(intents)); });
program.command("inspect").argument("<intent>").action(async (id) => { const value = await app().inspect(id); output(value, () => `${pc.bold(`${value.intent.intentId} ${value.intent.title}`)}\nState: ${value.intent.state}\nFiles: ${value.intent.operations.map((o) => o.path).join(", ") || "none"}\nDirect dependents: ${value.directDependents.join(", ") || "none"}\nTransitive dependents: ${value.transitiveDependents.join(", ") || "none"}`); });
program.command("impact").argument("<intent>").option("--format <format>", "json or html").action(async (id, options) => { const format = options.format as "json" | "html" | undefined; if (format && !["json", "html"].includes(format)) throw new IntentUndoError("Format must be json or html", ExitCode.INVALID); const value = await app().impact(id, format); output(value, () => formatImpact(value.report, value.path)); });

program.command("remove").argument("<intent>").option("--dry-run").option("--cascade").option("--apply").action(async (id, options) => { const plan = await app().plan(id, options.cascade ? "cascade" : "remove", { cascade: options.cascade }); await finishPlan(plan, options); });
program.command("repair").argument("<intent>").requiredOption("--issue <description>").option("--preserve <symbols>").option("--dry-run").option("--apply").action(async (id, options) => { const plan = await app().plan(id, "repair", { issue: options.issue, preserveContracts: csv(options.preserve) }); await finishPlan(plan, options); });
program.command("migrate").argument("<intent>").requiredOption("--preserve <symbols>").option("--issue <description>").option("--dry-run").option("--apply").action(async (id, options) => { const plan = await app().plan(id, "migrate", { issue: options.issue, preserveContracts: csv(options.preserve) }); await finishPlan(plan, options); });
program.command("validate").argument("<plan>").action(async (id) => { const report = await app().validate(id); output(report, () => report.passed ? pc.green("Validation PASS") : pc.red("Validation FAIL")); if (!report.passed) process.exitCode = ExitCode.VALIDATION_FAILED; });
program.command("apply").argument("<plan>").action(async (id) => { const result = await app().apply(id); output(result, () => pc.green(`Applied. Rollback run: ${result.runId}`)); });
program.command("rollback").argument("<run>").action(async (id) => { await app().rollback(id); output({ rolledBack: id }, () => pc.green(`Rolled back ${id}`)); });
program.command("audit").option("--verify").action(async () => { const valid = await app().store.verifyAudit(); output({ valid }, () => valid ? pc.green("Audit chain valid") : pc.red("Audit chain invalid")); if (!valid) process.exitCode = ExitCode.INVALID; });

async function finishPlan(plan: RepairPlan, options: { apply?: boolean }): Promise<void> { if (options.apply) { const result = await app().apply(plan.planId); output({ plan, ...result }, () => `${formatPlan(plan)}\n${pc.green(`Applied; rollback with ${result.runId}`)}`); } else output(plan, () => formatPlan(plan)); }
function csv(value?: string): string[] { return value ? value.split(",").map((x) => x.trim()).filter(Boolean) : []; }
function tableIntents(intents: IntentRecord[]): string { if (!intents.length) return "No intents recorded."; return intents.map((i) => `${i.intentId.padEnd(7)} ${i.state.padEnd(11)} ${i.title} (${i.operations.length} ops)`).join("\n"); }
function formatImpact(r: ImpactReport, path?: string): string { return `${pc.bold(`${r.targetIntent}: ${r.title}`)}\nRisk: ${r.risk} (${r.score})\nDirect dependents: ${r.directDependents.join(", ") || "none"}\nTransitive dependents: ${r.transitiveDependents.join(", ") || "none"}\nIndependent later intents: ${r.independentLaterIntents.join(", ") || "none"}\nRecommended: ${r.recommendedStrategy}${path ? `\nReport: ${path}` : ""}`; }
function formatPlan(p: RepairPlan): string { return `${pc.bold(`Plan ${p.planId}`)}\nStrategy: ${p.strategy}\nRisk: ${p.risk}\nAffected intents: ${p.affectedIntents.join(", ")}\nFiles: ${p.operations.map((o) => o.path).join(", ") || "none"}\n\n${p.unifiedDiff || "No deterministic edits proposed."}`; }

program.parseAsync().catch((error: unknown) => { if (error instanceof IntentUndoError) { console.error(pc.red(error.message)); process.exitCode = error.exitCode; } else { console.error(pc.red(error instanceof Error ? error.stack ?? error.message : String(error))); process.exitCode = ExitCode.INTERNAL; } });
