import { existsSync } from "node:fs";
import { resolve } from "node:path";
import YAML from "yaml";
import { z } from "zod";
import type { IntentUndoConfig } from "./types.js";
import { META_DIR, readText, writeText } from "./utils.js";

export const defaultConfig: IntentUndoConfig = {
  version: 1,
  include: ["**/*.{ts,tsx,js,jsx,json,yml,yaml,md}", "package-lock.json", "pnpm-lock.yaml"],
  exclude: ["dist/**", "coverage/**", "tmp/**"],
  maxFiles: 20,
  maxChangedLines: 500,
  network: false,
  validation: {
    defaultProfile: "default-ts",
    profiles: { "default-ts": { commands: ["npm run typecheck --if-present", "npm test --if-present"], timeoutMs: 120_000, allowedFiles: ["**"] } }
  }
};

const schema = z.object({
  version: z.literal(1), include: z.array(z.string()).min(1), exclude: z.array(z.string()),
  maxFiles: z.number().int().positive(), maxChangedLines: z.number().int().positive(), network: z.boolean(),
  validation: z.object({ defaultProfile: z.string(), profiles: z.record(z.string(), z.object({ commands: z.array(z.string()), timeoutMs: z.number().int().positive(), allowedFiles: z.array(z.string()) })) })
});

export async function loadConfig(root: string): Promise<IntentUndoConfig> {
  const path = resolve(root, META_DIR, "config.yml");
  if (!existsSync(path)) return defaultConfig;
  return schema.parse(YAML.parse(await readText(path))) as IntentUndoConfig;
}

export async function saveDefaultConfig(root: string): Promise<void> {
  await writeText(resolve(root, META_DIR, "config.yml"), YAML.stringify(defaultConfig));
}
