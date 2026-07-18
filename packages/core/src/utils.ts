import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile, stat, chmod } from "node:fs/promises";
import { dirname, relative, resolve, sep } from "node:path";
import fg from "fast-glob";
import type { Snapshot } from "./types.js";

export const META_DIR = ".intentundo";
export const sha256 = (value: string | Buffer): string => createHash("sha256").update(value).digest("hex");
export const shortId = (prefix: string): string => `${prefix}-${randomUUID().slice(0, 8).toUpperCase()}`;
export const isoNow = (): string => new Date().toISOString();

export async function ensureDir(path: string): Promise<void> { await mkdir(path, { recursive: true }); }
export async function readText(path: string): Promise<string> { return readFile(path, "utf8"); }
export async function writeText(path: string, value: string): Promise<void> { await ensureDir(dirname(path)); await writeFile(path, value, "utf8"); }
export async function readJson<T>(path: string): Promise<T> { return JSON.parse(await readText(path)) as T; }
export async function writeJson(path: string, value: unknown): Promise<void> { await writeText(path, `${JSON.stringify(value, null, 2)}\n`); }

export function normalizePath(root: string, path: string): string {
  const result = relative(root, resolve(root, path)).split(sep).join("/");
  if (result === ".." || result.startsWith("../")) throw new Error(`Path escapes workspace: ${path}`);
  return result;
}

export async function listWorkspaceFiles(root: string, include: string[], exclude: string[]): Promise<string[]> {
  return (await fg(include, { cwd: root, onlyFiles: true, dot: true, ignore: [...exclude, `${META_DIR}/**`, ".git/**", "node_modules/**"], followSymbolicLinks: false })).sort();
}

export async function workspaceSnapshot(root: string, include: string[], exclude: string[], objectWriter?: (content: Buffer) => Promise<string>): Promise<Snapshot> {
  const files = await listWorkspaceFiles(root, include, exclude);
  const snapshot: Snapshot = {};
  for (const path of files) {
    const full = resolve(root, path);
    const content = await readFile(full);
    const hash = objectWriter ? await objectWriter(content) : sha256(content);
    const fileStat = await stat(full);
    snapshot[path] = { hash, mode: fileStat.mode & 0o777 };
  }
  return snapshot;
}

export function snapshotHash(snapshot: Snapshot): string {
  return sha256(JSON.stringify(Object.entries(snapshot).sort(([a], [b]) => a.localeCompare(b))));
}

export async function restoreMode(path: string, mode?: number): Promise<void> { if (mode !== undefined) await chmod(path, mode); }

export function escapeHtml(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#039;");
}
