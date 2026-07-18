import { existsSync } from "node:fs";
import { appendFile, readFile, readdir, rename, unlink, copyFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import YAML from "yaml";
import { DatabaseSync } from "node:sqlite";
import type { AuditEvent, IntentRecord, RepairPlan, ValidationReport } from "./types.js";
import { META_DIR, ensureDir, isoNow, readJson, readText, sha256, shortId, writeJson, writeText } from "./utils.js";
import { IntentUndoError, ExitCode } from "./errors.js";

export class Store {
  readonly meta: string;
  constructor(readonly root: string) { this.meta = resolve(root, META_DIR); }

  async initialize(): Promise<void> {
    for (const path of ["objects", "intents", "plans", "reports", "runs", "transactions"]) await ensureDir(resolve(this.meta, path));
    if (!existsSync(resolve(this.meta, "audit.jsonl"))) await writeText(resolve(this.meta, "audit.jsonl"), "");
    const database = new DatabaseSync(resolve(this.meta, "index.sqlite"));
    database.exec("PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS intents (intent_id TEXT PRIMARY KEY, title TEXT NOT NULL, state TEXT NOT NULL, started_at TEXT NOT NULL, ended_at TEXT, operation_count INTEGER NOT NULL); CREATE TABLE IF NOT EXISTS metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL);");
    database.prepare("INSERT OR REPLACE INTO metadata(key,value) VALUES ('schema_version','1')").run(); database.close();
  }

  async putObject(content: Buffer | string): Promise<string> {
    const bytes = typeof content === "string" ? Buffer.from(content) : content;
    const hash = sha256(bytes); const path = resolve(this.meta, "objects", hash.slice(0, 2), hash.slice(2));
    if (!existsSync(path)) { await ensureDir(dirname(path)); await writeFileAtomic(path, bytes); }
    return hash;
  }

  objectPath(hash: string): string { return resolve(this.meta, "objects", hash.slice(0, 2), hash.slice(2)); }
  async getObject(hash: string): Promise<Buffer> {
    const value = await readFile(this.objectPath(hash));
    if (sha256(value) !== hash) throw new IntentUndoError(`Object integrity check failed: ${hash}`, ExitCode.INVALID);
    return value;
  }

  async saveIntent(intent: IntentRecord): Promise<void> {
    await writeText(resolve(this.meta, "intents", `${intent.intentId}.yml`), YAML.stringify(intent));
    const path = resolve(this.meta, "index.sqlite");
    if (existsSync(path)) { const database = new DatabaseSync(path); database.prepare("INSERT OR REPLACE INTO intents(intent_id,title,state,started_at,ended_at,operation_count) VALUES (?,?,?,?,?,?)").run(intent.intentId, intent.title, intent.state, intent.startedAt, intent.endedAt ?? null, intent.operations.length); database.close(); }
  }
  async getIntent(id: string): Promise<IntentRecord> {
    const path = resolve(this.meta, "intents", `${id}.yml`);
    if (!existsSync(path)) throw new IntentUndoError(`Unknown intent: ${id}`, ExitCode.INVALID);
    return YAML.parse(await readText(path)) as IntentRecord;
  }
  async listIntents(): Promise<IntentRecord[]> {
    const dir = resolve(this.meta, "intents"); if (!existsSync(dir)) return [];
    const names = (await readdir(dir)).filter((x) => x.endsWith(".yml")).sort();
    return Promise.all(names.map(async (name) => YAML.parse(await readText(resolve(dir, name))) as IntentRecord));
  }
  async nextIntentId(): Promise<string> { return `I-${String((await this.listIntents()).length + 1).padStart(3, "0")}`; }

  async savePlan(plan: RepairPlan): Promise<void> { await writeJson(resolve(this.meta, "plans", `${plan.planId}.json`), plan); }
  async getPlan(id: string): Promise<RepairPlan> {
    const path = resolve(this.meta, "plans", `${id}.json`); if (!existsSync(path)) throw new IntentUndoError(`Unknown plan: ${id}`, ExitCode.INVALID); return readJson(path);
  }
  async saveValidation(id: string, report: ValidationReport): Promise<void> { await writeJson(resolve(this.meta, "runs", `${id}.json`), report); }

  async appendAudit(action: string, target: string | undefined, data: Record<string, unknown>, actor = process.env.USER ?? "developer"): Promise<AuditEvent> {
    const path = resolve(this.meta, "audit.jsonl"); let previousHash: string | null = null;
    const text = existsSync(path) ? await readText(path) : ""; const lines = text.trim().split("\n").filter(Boolean);
    if (lines.length) previousHash = (JSON.parse(lines.at(-1)!) as AuditEvent).hash;
    const base = { version: 1 as const, id: shortId("A"), at: isoNow(), action, actor, target, data, previousHash };
    const event: AuditEvent = { ...base, hash: sha256(JSON.stringify(base)) };
    await appendFile(path, `${JSON.stringify(event)}\n`, "utf8"); return event;
  }

  async verifyAudit(): Promise<boolean> {
    const path = resolve(this.meta, "audit.jsonl"); if (!existsSync(path)) return true;
    let previous: string | null = null;
    for (const line of (await readText(path)).split("\n").filter(Boolean)) {
      const event = JSON.parse(line) as AuditEvent; const { hash, ...base } = event;
      if (event.previousHash !== previous || sha256(JSON.stringify(base)) !== hash) return false; previous = hash;
    }
    return true;
  }
}

async function writeFileAtomic(path: string, value: Buffer): Promise<void> {
  const temporary = `${path}.${process.pid}.tmp`; await ensureDir(dirname(path));
  await import("node:fs/promises").then(({ writeFile }) => writeFile(temporary, value)); await rename(temporary, path);
}
