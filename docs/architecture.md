# Architecture

The CLI is a thin presentation layer over `@intentundo/core`. Core commands flow through six boundaries:

1. The recorder snapshots allowed files into the SHA-256 object store at `begin` and `end`.
2. The analyzer compares snapshots and extracts TypeScript/JavaScript declarations, imports, calls, types, config keys, changed lines, and unified diffs.
3. The graph builder relates later intents to earlier ones and retains file/symbol evidence for every edge.
4. The planner calculates transitive impact, conflicts, risk, and an immutable candidate plan tied to the current workspace hash.
5. The validator copies the workspace to an isolated temporary directory, applies the candidate only there, and runs allowlisted commands with a timeout.
6. Apply verifies optimistic concurrency again, writes a rollback object, copies validated bytes to the real tree, and appends a hash-linked audit event.

```mermaid
flowchart LR
  A[CLI / agent hook] --> R[Session recorder]
  R --> O[(Object store + SQLite index)]
  R --> C[Change analyzer]
  C --> G[Dependency graph]
  G --> P[Repair planner]
  P --> S[Patch synthesizer]
  S --> V[Temporary validation workspace]
  V -->|pass| W[Working tree]
  V -->|fail| X[Discard candidate]
  P --> H[JSON / HTML reporter]
  W --> U[Rollback object + audit chain]
```

## Determinism and stable identity

Symbols combine module path, qualified declaration name, syntax kind, and normalized signature hash. Inverse operations act on recorded semantic text fragments in the current file rather than line numbers. If an added/replaced fragment no longer has an exact safe anchor, synthesis returns exit code 4 instead of guessing.

## Storage

- `objects/ab/cdef...`: immutable content addressed by SHA-256.
- `intents/I-001.yml`: open, human-readable provenance and AST operations.
- `index.sqlite`: query-oriented intent metadata and independent schema version.
- `plans/*.json`: workspace-bound proposed operations and review diff.
- `runs/*-rollback.json`: pre-apply file objects.
- `audit.jsonl`: append-only event chain where each event includes the previous hash.

## Extension seams

`ChangeAnalyzer`, graph construction, planning recipes, validation profiles, and report writers are independent modules. Future parsers and agent adapters can add evidence without changing the version-1 record envelope.
