import { createTwoFilesPatch, diffLines } from "diff";
import { Project, SyntaxKind, Node } from "ts-morph";
import type { ChangeOperation, Snapshot, SymbolEvidence } from "./types.js";
import { sha256 } from "./utils.js";
import { Store } from "./store.js";

const sourceExtensions = /\.(?:[cm]?[jt]sx?)$/i;

interface Facts { symbols: SymbolEvidence[]; imports: string[]; calls: string[]; types: string[]; configKeys: string[] }

function symbolId(path: string, name: string, kind: string, signature: string): string { return sha256(`${path}:${name}:${kind}:${signature}`).slice(0, 24); }

function factsForSource(path: string, content: string): Facts {
  if (!sourceExtensions.test(path)) return { symbols: [], imports: [], calls: [], types: [], configKeys: configFacts(path, content) };
  const project = new Project({ useInMemoryFileSystem: true, skipAddingFilesFromTsConfig: true });
  const file = project.createSourceFile(path, content, { overwrite: true });
  const symbols: SymbolEvidence[] = [];
  const declarations = file.getDescendants().filter((node) =>
    Node.isFunctionDeclaration(node) || Node.isClassDeclaration(node) || Node.isInterfaceDeclaration(node) ||
    Node.isTypeAliasDeclaration(node) || Node.isEnumDeclaration(node) || Node.isMethodDeclaration(node) ||
    Node.isVariableDeclaration(node)
  );
  for (const node of declarations) {
    const named = node as typeof node & { getName?: () => string | undefined };
    const name = named.getName?.(); if (!name) continue;
    const kind = node.getKindName();
    const signature = "getParameters" in node && typeof node.getParameters === "function"
      ? `${name}(${node.getParameters().map((p) => p.getTypeNode()?.getText() ?? "unknown").join(",")})`
      : `${name}:${kind}`;
    symbols.push({ id: symbolId(path, name, kind, sha256(signature)), name, kind, file: path, line: node.getStartLineNumber(), signatureHash: sha256(signature) });
  }
  const imports = file.getImportDeclarations().map((x) => x.getModuleSpecifierValue());
  const calls = file.getDescendantsOfKind(SyntaxKind.CallExpression).map((x) => x.getExpression().getText()).filter((x) => !["describe", "it", "test", "expect"].includes(x));
  const types = file.getDescendantsOfKind(SyntaxKind.TypeReference).map((x) => x.getTypeName().getText());
  return { symbols, imports: unique(imports), calls: unique(calls), types: unique(types), configKeys: configFacts(path, content) };
}

function configFacts(path: string, content: string): string[] {
  if (!/(?:config|\.env|package\.json|ya?ml)/i.test(path)) return [];
  const keys = [...content.matchAll(/(?:process\.env\.)?([A-Z][A-Z0-9_]{2,})|["']([A-Za-z][\w.-]+)["']\s*:/g)].map((m) => m[1] ?? m[2]).filter(Boolean) as string[];
  return unique(keys);
}

function unique<T>(values: T[]): T[] { return [...new Set(values)].sort() }
function byKey(values: SymbolEvidence[]): Map<string, SymbolEvidence> { return new Map(values.map((v) => [`${v.kind}:${v.name}`, v])); }

export class ChangeAnalyzer {
  constructor(private readonly store: Store) {}

  async analyze(before: Snapshot, after: Snapshot): Promise<ChangeOperation[]> {
    const paths = unique([...Object.keys(before), ...Object.keys(after)]); const operations: ChangeOperation[] = [];
    for (const path of paths) {
      const beforeEntry = before[path]; const afterEntry = after[path];
      if (beforeEntry?.hash === afterEntry?.hash) continue;
      const beforeText = beforeEntry ? (await this.store.getObject(beforeEntry.hash)).toString("utf8") : "";
      const afterText = afterEntry ? (await this.store.getObject(afterEntry.hash)).toString("utf8") : "";
      const beforeFacts = factsForSource(path, beforeText); const afterFacts = factsForSource(path, afterText);
      const oldSymbols = byKey(beforeFacts.symbols); const newSymbols = byKey(afterFacts.symbols);
      const symbolsAdded = [...newSymbols].filter(([key]) => !oldSymbols.has(key)).map(([, value]) => value);
      const symbolsRemoved = [...oldSymbols].filter(([key]) => !newSymbols.has(key)).map(([, value]) => value);
      const symbolsTouched = [...newSymbols].filter(([key, value]) => oldSymbols.has(key) && oldSymbols.get(key)!.signatureHash !== value.signatureHash).map(([, value]) => value);
      const parts = diffLines(beforeText, afterText); let addedLines = 0; let removedLines = 0;
      for (const part of parts) { const count = part.count ?? part.value.split("\n").length - 1; if (part.added) addedLines += count; if (part.removed) removedLines += count; }
      operations.push({
        id: `OP-${String(operations.length + 1).padStart(4, "0")}`,
        kind: !beforeEntry ? "ADD_FILE" : !afterEntry ? "DELETE_FILE" : "MODIFY_FILE", path,
        beforeHash: beforeEntry?.hash, afterHash: afterEntry?.hash, addedLines, removedLines,
        symbolsAdded, symbolsRemoved, symbolsTouched,
        imports: afterFacts.imports, calls: afterFacts.calls, types: afterFacts.types, configKeys: afterFacts.configKeys,
        unifiedDiff: createTwoFilesPatch(`a/${path}`, `b/${path}`, beforeText, afterText, "before", "after", { context: 3 })
      });
    }
    return operations;
  }
}
