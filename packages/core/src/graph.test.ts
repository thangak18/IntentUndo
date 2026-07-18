import { describe, expect, it } from "vitest";
import { buildDependencyGraph, dependentsOf } from "./graph.js";
import type { ChangeOperation, IntentRecord } from "./types.js";

const op = (path: string, values: Partial<ChangeOperation> = {}): ChangeOperation => ({ id: "OP-1", kind: "ADD_FILE", path, addedLines: 1, removedLines: 0, symbolsAdded: [], symbolsRemoved: [], symbolsTouched: [], imports: [], calls: [], types: [], configKeys: [], unifiedDiff: "", ...values });
const intent = (id: string, index: number, operations: ChangeOperation[]): IntentRecord => ({ version: 1, intentId: id, title: id, prompt: id, agent: "test", sessionId: "S", startedAt: `2026-01-0${index}T00:00:00Z`, baseGitHead: null, state: "RECORDED", before: {}, after: {}, operations, validationProfile: "default-ts" });

describe("dependency graph", () => {
  it("finds direct and transitive symbol dependencies with evidence", () => {
    const cache = { id: "s1", name: "RedisCache", kind: "ClassDeclaration", file: "src/RedisCache.ts", line: 1, signatureHash: "h" };
    const metrics = { id: "s2", name: "CacheMetrics", kind: "InterfaceDeclaration", file: "src/metrics.ts", line: 1, signatureHash: "h" };
    const intents = [
      intent("I-001", 1, [op("src/RedisCache.ts", { symbolsAdded: [cache] })]),
      intent("I-002", 2, [op("src/metrics.ts", { imports: ["./RedisCache"], symbolsAdded: [metrics] })]),
      intent("I-004", 3, [op("src/alerts.ts", { imports: ["./metrics"], types: ["CacheMetrics"] })])
    ];
    const graph = buildDependencyGraph(intents); const deps = dependentsOf(graph, "I-001");
    expect(deps.direct).toEqual(["I-002"]); expect(deps.transitive).toEqual(["I-004"]);
    expect(graph.edges.every((edge) => edge.evidence.file && edge.evidence.detail)).toBe(true);
  });
});
