import type { ChangeOperation, DependencyEdge, DependencyGraph, ImpactReport, IntentRecord, Risk } from "./types.js";
import { snapshotHash } from "./utils.js";

const sourceNames = (ops: ChangeOperation[]): Set<string> => new Set(ops.flatMap((o) => [...o.symbolsAdded, ...o.symbolsTouched]).map((s) => s.name));

function importsPath(importName: string, targetPath: string): boolean {
  const normalized = importName.replace(/^\.\//, "").replace(/^\.\.\//, "").replace(/\.(?:[cm]?[jt]sx?)$/, "");
  const target = targetPath.replace(/\.(?:[cm]?[jt]sx?)$/, "");
  return target.endsWith(normalized) || target.endsWith(`/${normalized}`);
}

export function buildDependencyGraph(intents: IntentRecord[]): DependencyGraph {
  const sorted = [...intents].filter((i) => i.state !== "RECORDING").sort((a, b) => a.startedAt.localeCompare(b.startedAt));
  const edges: DependencyEdge[] = []; const seen = new Set<string>();
  const add = (edge: DependencyEdge) => { const key = `${edge.from}:${edge.to}:${edge.type}:${edge.evidence.file}:${edge.evidence.symbol ?? ""}`; if (!seen.has(key)) { seen.add(key); edges.push(edge); } };
  for (let laterIndex = 0; laterIndex < sorted.length; laterIndex++) {
    const later = sorted[laterIndex]!;
    for (let earlierIndex = 0; earlierIndex < laterIndex; earlierIndex++) {
      const earlier = sorted[earlierIndex]!; const earlierSymbols = sourceNames(earlier.operations);
      const earlierFiles = new Set(earlier.operations.map((o) => o.path));
      for (const operation of later.operations) {
        for (const imported of operation.imports) if ([...earlierFiles].some((p) => importsPath(imported, p))) add({ from: later.intentId, to: earlier.intentId, type: "IMPORTS", required: true, evidence: { file: operation.path, detail: `imports ${imported}` } });
        for (const call of operation.calls) { const symbol = [...earlierSymbols].find((name) => call === name || call.endsWith(`.${name}`)); if (symbol) add({ from: later.intentId, to: earlier.intentId, type: "CALLS", required: true, evidence: { file: operation.path, symbol, detail: `calls ${call}` } }); }
        for (const type of operation.types) if (earlierSymbols.has(type)) add({ from: later.intentId, to: earlier.intentId, type: "USES_TYPE", required: true, evidence: { file: operation.path, symbol: type, detail: `uses type ${type}` } });
        for (const key of operation.configKeys) for (const earlierOp of earlier.operations) if (earlierOp.configKeys.includes(key)) add({ from: later.intentId, to: earlier.intentId, type: "CONFIGURES", required: true, evidence: { file: operation.path, symbol: key, detail: `uses config key ${key}` } });
        const earlierOp = earlier.operations.find((o) => o.path === operation.path);
        if (earlierOp) {
          const laterNames = new Set([...operation.symbolsAdded, ...operation.symbolsTouched].map((s) => s.name));
          const overlap = [...earlierSymbols].find((name) => laterNames.has(name));
          if (overlap) add({ from: later.intentId, to: earlier.intentId, type: "TOUCHES_SAME_NODE", required: false, evidence: { file: operation.path, symbol: overlap, detail: `touches the same AST symbol ${overlap}` } });
          if (/\.(?:test|spec)\.[cm]?[jt]sx?$/.test(operation.path)) add({ from: later.intentId, to: earlier.intentId, type: "TESTS", required: true, evidence: { file: operation.path, detail: `tests artifacts changed by ${earlier.intentId}` } });
        }
      }
    }
  }
  return { version: 1, generatedAt: new Date().toISOString(), nodes: sorted.map((i) => i.intentId), edges };
}

export function dependentsOf(graph: DependencyGraph, target: string): { direct: string[]; transitive: string[] } {
  const direct = unique(graph.edges.filter((e) => e.to === target).map((e) => e.from)); const all = new Set(direct); const queue = [...direct];
  while (queue.length) { const current = queue.shift()!; for (const id of graph.edges.filter((e) => e.to === current).map((e) => e.from)) if (!all.has(id)) { all.add(id); queue.push(id); } }
  return { direct, transitive: [...all].filter((x) => !direct.includes(x)).sort() };
}

export function impactFor(target: IntentRecord, intents: IntentRecord[], graph: DependencyGraph, currentWorkspaceHash: string): ImpactReport {
  const { direct, transitive } = dependentsOf(graph, target.intentId); const later = intents.filter((i) => i.startedAt > target.startedAt).map((i) => i.intentId);
  const relevantEdges = graph.edges.filter((e) => e.to === target.intentId || direct.includes(e.to) || transitive.includes(e.to));
  const conflicts: ImpactReport["conflicts"] = relevantEdges.map((edge) => ({ class: edge.required ? "C2" : "C1", intent: edge.from, file: edge.evidence.file, detail: edge.evidence.detail }));
  const changedLines = target.operations.reduce((n, o) => n + o.addedLines + o.removedLines, 0); let score = 0;
  if (conflicts.some((c) => c.class === "C1")) score += 2;
  if (relevantEdges.some((e) => e.type === "USES_TYPE")) score += 3;
  if (target.operations.some((o) => /(?:package|lock|config|\.env)/i.test(o.path))) score += 2;
  if (!target.operations.some((o) => /\.(?:test|spec)\./.test(o.path))) score += 2;
  if (target.operations.length > 20 || changedLines > 500) score += 2;
  const risk: Risk = score >= 6 ? "HIGH" : score >= 3 ? "MEDIUM" : "LOW";
  return { version: 1, targetIntent: target.intentId, title: target.title, risk, score, directDependents: direct, transitiveDependents: transitive,
    independentLaterIntents: later.filter((id) => !direct.includes(id) && !transitive.includes(id)), conflicts,
    recommendedStrategy: direct.length ? "REPAIR_PRESERVE_CONTRACT" : "SELECTIVE_REMOVE", affectedFiles: unique(target.operations.map((o) => o.path)), edges: relevantEdges, workspaceHash: currentWorkspaceHash };
}

function unique(values: string[]): string[] { return [...new Set(values)].sort() }
