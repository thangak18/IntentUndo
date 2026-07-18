import { afterEach, describe, expect, it } from "vitest";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import YAML from "yaml";
import { IntentUndo, IntentUndoError } from "../packages/core/src/index.js";

const roots: string[] = [];
afterEach(async () => { await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true }))); });

async function fixture(): Promise<{ root: string; app: IntentUndo }> {
  const root = await mkdtemp(resolve(tmpdir(), "intentundo-test-")); roots.push(root); await mkdir(resolve(root, "src"));
  await writeFile(resolve(root, "package.json"), JSON.stringify({ name: "fixture", type: "module", scripts: { typecheck: "node -e \"process.exit(0)\"", test: "node -e \"process.exit(0)\"" } }, null, 2));
  await writeFile(resolve(root, "src/ProductService.ts"), `export class ProductService {\n  constructor(private repository: any) {}\n  async findById(id: number) {\n    return this.repository.findById(id);\n  }\n}\n`);
  const app = new IntentUndo(root); await app.init(); return { root, app };
}

async function record(app: IntentUndo, title: string, edit: () => Promise<void>) { const intent = await app.begin(title, { agent: "vitest" }); await edit(); return app.end(); }

describe("IntentUndo lifecycle", () => {
  it("initializes without changing source and records AST-aware provenance", async () => {
    const { root, app } = await fixture(); const before = await readFile(resolve(root, "src/ProductService.ts"), "utf8");
    await record(app, "Add banner", async () => writeFile(resolve(root, "src/banner.ts"), "export const banner = 'hello';\n"));
    expect(await readFile(resolve(root, "src/ProductService.ts"), "utf8")).toBe(before);
    const [intent] = await app.list(); expect(intent?.operations[0]?.kind).toBe("ADD_FILE"); expect(intent?.operations[0]?.symbolsAdded[0]?.name).toBe("banner");
    expect(await app.store.verifyAudit()).toBe(true);
  });

  it("blocks required dependents and reports direct/transitive closure", async () => {
    const { root, app } = await fixture();
    await record(app, "Add Redis caching", async () => writeFile(resolve(root, "src/RedisCache.ts"), "export class RedisCache { get(){} }\n"));
    await record(app, "Add cache metrics", async () => writeFile(resolve(root, "src/metrics.ts"), "import { RedisCache } from './RedisCache.js';\nexport interface CacheMetrics { hits: number }\nexport const cache = new RedisCache();\n"));
    await record(app, "Add hit-rate alert", async () => writeFile(resolve(root, "src/alert.ts"), "import type { CacheMetrics } from './metrics.js';\nexport const alert = (m: CacheMetrics) => m.hits < 1;\n"));
    const { report, path } = await app.impact("I-001", "html"); expect(report.directDependents).toEqual(["I-002"]); expect(report.transitiveDependents).toEqual(["I-003"]);
    const html = await readFile(path!, "utf8"); expect(html).toContain("<main>"); expect(html).toContain("Dependency evidence"); expect(html).toContain("<table>");
    await expect(app.plan("I-001", "remove")).rejects.toMatchObject({ exitCode: 3 });
  });

  it("cascade-removes dependent intents and can roll back the applied run", async () => {
    const { root, app } = await fixture();
    await record(app, "Add Redis caching", async () => writeFile(resolve(root, "src/RedisCache.ts"), "export class RedisCache { get(){} }\n"));
    await record(app, "Add cache metrics", async () => writeFile(resolve(root, "src/metrics.ts"), "import { RedisCache } from './RedisCache.js';\nexport const cache = new RedisCache();\n"));
    await record(app, "Add independent DTO", async () => writeFile(resolve(root, "src/ProductResponse.ts"), "export interface ProductResponse { id: number }\n"));
    const plan = await app.plan("I-001", "cascade"); expect(plan.affectedIntents).toEqual(["I-001", "I-002"]);
    const { runId } = await app.apply(plan.planId); await expect(readFile(resolve(root, "src/RedisCache.ts"), "utf8")).rejects.toThrow();
    expect(await readFile(resolve(root, "src/ProductResponse.ts"), "utf8")).toContain("ProductResponse");
    await app.rollback(runId); expect(await readFile(resolve(root, "src/RedisCache.ts"), "utf8")).toContain("RedisCache");
  });

  it("keeps the workspace byte-identical when validation fails", async () => {
    const { root, app } = await fixture(); await record(app, "Add banner", async () => writeFile(resolve(root, "src/banner.ts"), "export const banner = true;\n"));
    const plan = await app.plan("I-001", "remove"); const configPath = resolve(root, ".intentundo/config.yml"); const config = YAML.parse(await readFile(configPath, "utf8")); config.validation.profiles["default-ts"].commands = ["node -e \"process.exit(1)\""]; await writeFile(configPath, YAML.stringify(config));
    const before = await readFile(resolve(root, "src/banner.ts")); await expect(app.apply(plan.planId)).rejects.toMatchObject({ exitCode: 5 }); expect(await readFile(resolve(root, "src/banner.ts"))).toEqual(before);
  });

  it("repairs cache invalidation while preserving declarations", async () => {
    const { root, app } = await fixture();
    await record(app, "Add Redis caching", async () => writeFile(resolve(root, "src/ProductService.ts"), `export interface CacheMetrics { hits: number }\nexport class ProductService {\n  constructor(private repository: any, private cache: any) {}\n  async findById(id: number) {\n    const cached = await this.cache.get(\`product:\${id}\`);\n    if (cached) return cached;\n    return this.repository.findById(id);\n  }\n  async update(id: number, input: unknown) {\n    await this.repository.update(id, input);\n  }\n}\n`));
    const plan = await app.plan("I-001", "repair", { issue: "cache invalidation is missing", preserveContracts: ["CacheMetrics"] }); expect(plan.unifiedDiff).toContain("this.cache.delete");
    await app.apply(plan.planId); const code = await readFile(resolve(root, "src/ProductService.ts"), "utf8"); expect(code).toContain("this.cache.delete(`product:${id}`)"); expect(code).toContain("interface CacheMetrics");
  });

  it("rejects a stale plan and a corrupt content-addressed object", async () => {
    const { root, app } = await fixture(); await record(app, "Add banner", async () => writeFile(resolve(root, "src/banner.ts"), "export const banner = true;\n"));
    const plan = await app.plan("I-001", "remove"); await writeFile(resolve(root, "src/untracked.ts"), "export const manual = true;\n");
    await expect(app.apply(plan.planId)).rejects.toMatchObject({ exitCode: 6 }); await rm(resolve(root, "src/untracked.ts"));
    const intent = await app.store.getIntent("I-001"); const hash = intent.operations[0]!.afterHash!; await writeFile(app.store.objectPath(hash), "tampered");
    await expect(app.store.getObject(hash)).rejects.toMatchObject({ exitCode: 2 });
  });

  it("creates a basic migration patch that restores a recorded public contract", async () => {
    const { root, app } = await fixture();
    await record(app, "Add cache contract", async () => writeFile(resolve(root, "src/contracts.ts"), "export interface CachePort { get(key: string): Promise<unknown> }\n"));
    await writeFile(resolve(root, "src/contracts.ts"), "export const replacement = true;\n");
    const { report } = await app.impact("I-001");
    // Analyze the manual edit as a fresh current state, then plan from the recorded contract.
    const plan = await app.plan("I-001", "migrate", { preserveContracts: ["CachePort"] });
    expect(plan.unifiedDiff).toContain("interface CachePort"); expect(report.targetIntent).toBe("I-001");
  });
});
