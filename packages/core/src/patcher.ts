import { diffLines, createTwoFilesPatch } from "diff";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import type { IntentRecord, PlanOperation, RepairPlan, Risk, Snapshot, Strategy } from "./types.js";
import { IntentUndoError, ExitCode } from "./errors.js";
import { Store } from "./store.js";
import { isoNow, sha256, shortId } from "./utils.js";
import { Project } from "ts-morph";

function inverseText(before: string, after: string, current: string, path: string): string {
  if (current === after) return before;
  const parts = diffLines(before, after); let result = current; let removed = ""; let added = "";
  const flush = () => {
    if (!added && !removed) return;
    if (added && result.includes(added)) result = result.replace(added, removed);
    else if (!added && removed) {
      throw new IntentUndoError(`Cannot safely restore removed text in ${path}; no stable anchor remains`, ExitCode.PATCH_FAILED);
    } else throw new IntentUndoError(`Semantic inverse conflict in ${path}; target fragment changed after recording`, ExitCode.PATCH_FAILED);
    removed = ""; added = "";
  };
  for (const part of parts) {
    if (!part.added && !part.removed) { flush(); continue; }
    if (part.removed) removed += part.value;
    if (part.added) added += part.value;
  }
  flush(); return result;
}

async function planRemoveOperations(store: Store, intents: IntentRecord[]): Promise<PlanOperation[]> {
  const staged = new Map<string, string | null>(); const evidence = new Map<string, string[]>();
  const current = async (path: string): Promise<string | null> => {
    if (staged.has(path)) return staged.get(path)!; const full = resolve(store.root, path); return existsSync(full) ? readFile(full, "utf8") : null;
  };
  for (const intent of [...intents].sort((a, b) => b.startedAt.localeCompare(a.startedAt))) {
    for (const operation of [...intent.operations].reverse()) {
      const now = await current(operation.path); let next: string | null;
      if (operation.kind === "ADD_FILE") {
        const after = operation.afterHash ? (await store.getObject(operation.afterHash)).toString("utf8") : "";
        if (now === after) next = null;
        else if (now === null) continue;
        else next = inverseText("", after, now, operation.path);
      } else if (operation.kind === "DELETE_FILE") {
        if (now !== null) throw new IntentUndoError(`Cannot restore deleted file ${operation.path}: path already exists`, ExitCode.PATCH_FAILED);
        next = operation.beforeHash ? (await store.getObject(operation.beforeHash)).toString("utf8") : "";
      } else {
        if (now === null) throw new IntentUndoError(`Cannot invert ${operation.path}: file is missing`, ExitCode.PATCH_FAILED);
        const before = operation.beforeHash ? (await store.getObject(operation.beforeHash)).toString("utf8") : "";
        const after = operation.afterHash ? (await store.getObject(operation.afterHash)).toString("utf8") : "";
        next = inverseText(before, after, now, operation.path);
      }
      staged.set(operation.path, next); const list = evidence.get(operation.path) ?? []; list.push(`${intent.intentId}:${operation.id}`); evidence.set(operation.path, list);
    }
  }
  const output: PlanOperation[] = [];
  for (const [path, next] of [...staged].sort(([a], [b]) => a.localeCompare(b))) {
    const full = resolve(store.root, path); const before = existsSync(full) ? await readFile(full) : undefined;
    const beforeHash = before ? sha256(before) : undefined;
    if (next === null) output.push({ path, action: "delete", beforeHash, evidence: evidence.get(path)!.join(", ") });
    else { const contentHash = await store.putObject(next); if (beforeHash !== contentHash) output.push({ path, action: "write", beforeHash, afterHash: contentHash, contentHash, evidence: evidence.get(path)!.join(", ") }); }
  }
  return output;
}

async function planCacheInvalidation(store: Store, target: IntentRecord, issue: string): Promise<PlanOperation[]> {
  if (!/(?:invalidat|stale|cache)/i.test(issue)) throw new IntentUndoError("Deterministic repair recipes do not recognize this issue; proposal-only mode required", ExitCode.PATCH_FAILED);
  for (const operation of target.operations) {
    if (!/\.[cm]?[jt]s$/.test(operation.path)) continue;
    const full = resolve(store.root, operation.path); if (!existsSync(full)) continue; const text = await readFile(full, "utf8");
    if (text.includes("this.cache.delete(") || !text.includes("this.cache")) continue;
    const method = /(async\s+(?:update|save|updateById)\s*\([^)]*\)\s*(?::[^{]+)?\{)([\s\S]*?)(\n\s*\})/m.exec(text);
    if (method?.index === undefined) continue;
    const body = method[2]!; const idMatch = method[1]!.match(/\((\w+)/); const id = idMatch?.[1] ?? "id";
    const repoLine = /(\n\s*(?:const\s+\w+\s*=\s*)?await\s+this\.(?:repository|repo)\.(?:update|save)[^;]*;)/.exec(body);
    const insertion = `\n    await this.cache.delete(\`product:\${${id}}\`);`;
    const newBody = repoLine ? body.replace(repoLine[1]!, `${repoLine[1]}${insertion}`) : `${body}${insertion}`;
    const next = `${text.slice(0, method.index)}${method[1]}${newBody}${method[3]}${text.slice(method.index + method[0].length)}`;
    const hash = await store.putObject(next);
    return [{ path: operation.path, action: "write", beforeHash: sha256(text), afterHash: hash, contentHash: hash, evidence: `repair recipe cache-invalidation; preserves public declarations` }];
  }
  throw new IntentUndoError("No safe cache invalidation insertion point was found", ExitCode.PATCH_FAILED);
}

async function planContractMigration(store: Store, target: IntentRecord, contracts: string[]): Promise<PlanOperation[]> {
  if (!contracts.length) throw new IntentUndoError("Migration requires at least one preserved contract", ExitCode.INVALID);
  const staged = new Map<string, { before: string; after: string; names: string[] }>();
  for (const name of contracts) {
    let found = false;
    for (const operation of target.operations) {
      if (!operation.afterHash || !/\.[cm]?[jt]sx?$/.test(operation.path)) continue;
      const recorded = (await store.getObject(operation.afterHash)).toString("utf8"); const project = new Project({ useInMemoryFileSystem: true }); const file = project.createSourceFile(operation.path, recorded, { overwrite: true });
      const declaration = file.getInterface(name) ?? file.getTypeAlias(name) ?? file.getClass(name) ?? file.getEnum(name) ?? file.getFunction(name);
      if (!declaration) continue; found = true; const full = resolve(store.root, operation.path); const current = staged.get(operation.path)?.after ?? (existsSync(full) ? await readFile(full, "utf8") : "");
      if (new RegExp(`\\b(?:interface|type|class|enum|function)\\s+${name}\\b`).test(current)) break;
      const before = staged.get(operation.path)?.before ?? current; staged.set(operation.path, { before, after: `${current.trimEnd()}\n\n${declaration.getFullText().trim()}\n`, names: [...(staged.get(operation.path)?.names ?? []), name] }); break;
    }
    if (!found) throw new IntentUndoError(`Preserved contract was not found in recorded artifacts: ${name}`, ExitCode.PATCH_FAILED);
  }
  const operations: PlanOperation[] = [];
  for (const [path, value] of staged) { const hash = await store.putObject(value.after); operations.push({ path, action: "write", beforeHash: sha256(value.before), afterHash: hash, contentHash: hash, evidence: `restore preserved contract(s): ${value.names.join(", ")}` }); }
  return operations;
}

export async function createPlan(args: { store: Store; target: IntentRecord; cascade: IntentRecord[]; strategy: Strategy; issue?: string; preserveContracts?: string[]; risk: Risk; score: number; workspaceHash: string }): Promise<RepairPlan> {
  let operations: PlanOperation[];
  if (args.strategy === "remove" || args.strategy === "cascade") operations = await planRemoveOperations(args.store, args.strategy === "cascade" ? [args.target, ...args.cascade] : [args.target]);
  else if (args.strategy === "repair" && args.issue) operations = await planCacheInvalidation(args.store, args.target, args.issue);
  else if (args.strategy === "migrate") operations = await planContractMigration(args.store, args.target, args.preserveContracts ?? []);
  else operations = [];
  let unifiedDiff = "";
  for (const operation of operations) {
    const full = resolve(args.store.root, operation.path); const before = existsSync(full) ? await readFile(full, "utf8") : "";
    const after = operation.action === "delete" ? "" : (await args.store.getObject(operation.contentHash!)).toString("utf8");
    unifiedDiff += createTwoFilesPatch(`a/${operation.path}`, `b/${operation.path}`, before, after, "current", "candidate", { context: 3 });
  }
  return { version: 1, planId: shortId("P"), targetIntent: args.target.intentId, strategy: args.strategy, issue: args.issue,
    preserveContracts: args.preserveContracts ?? [], createdAt: isoNow(), status: "PROPOSED", risk: args.risk, score: args.score,
    workspaceHash: args.workspaceHash, affectedIntents: [args.target.intentId, ...args.cascade.map((i) => i.intentId)], operations, unifiedDiff };
}
