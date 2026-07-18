# IntentUndo

IntentUndo is a local-first TypeScript CLI for revising an earlier AI coding intent without discarding unrelated later work. It records content-addressed before/after snapshots, maps changes to AST symbols, builds an evidence-backed intent dependency graph, synthesizes selective inverse patches, and validates candidates outside the working tree before applying them.

This repository implements the MVP described in `IntentUndo_Project_Proposal_VI.pdf` (18 July 2026).

## What works

- `init`, `begin`, `end`, `list`, `inspect`, `impact`, `remove`, `repair`, `migrate`, `validate`, `apply`, and `rollback`.
- TypeScript/JavaScript AST symbol, import, call, type, config, test, and same-node evidence.
- Direct and transitive dependent detection with C1/C2 conflict reporting.
- Selective semantic inverse for added/deleted/modified text that preserves later non-overlapping edits.
- Cascade removal and a deterministic cache-invalidation repair recipe.
- Basic public-contract migration by restoring recorded interfaces, types, classes, enums, or functions.
- Candidate-only validation, timeout handling, file allowlists, diff-size limits, snapshot mismatch detection, rollback objects, and HIGH-risk proposal-only behavior.
- YAML intents, SQLite index, SHA-256 object integrity, JSON plans/reports, accessible HTML reports, and a hash-chained JSONL audit log.
- No LLM or network adapter is enabled. Validation subprocesses receive npm offline mode by default.

## Install and build

Requirements: Node.js 22.5 or newer and npm/pnpm.

```bash
pnpm install
pnpm build
pnpm test
pnpm link --global
```

Or run the local CLI directly:

```bash
node packages/cli/dist/index.js --help
```

## Typical workflow

```bash
intentundo init
intentundo begin "Add Redis caching" --agent codex
# Let an agent or developer edit the workspace.
intentundo end --validate

intentundo list
intentundo inspect I-001
intentundo impact I-001 --format html
intentundo remove I-001 --dry-run
intentundo repair I-001 --issue "cache invalidation is missing" --preserve CachePort,CacheMetrics
intentundo validate P-12345678
intentundo apply P-12345678
intentundo rollback R-12345678
```

All mutating commands create a plan first. Omitting `--apply` is a dry run and does not change source files. A direct `remove` exits with code 3 when required dependents exist; use repair, migrate, or an explicitly reviewed cascade.

## Exit codes

| Code | Meaning |
| --- | --- |
| 0 | Success or read-only command completed |
| 2 | Invalid input/configuration or integrity failure |
| 3 | Dependency/policy conflict |
| 4 | Patch synthesis failed |
| 5 | Validation failed; real workspace unchanged |
| 6 | Dirty workspace or snapshot mismatch |
| 10 | Internal error |

## Local data

IntentUndo stores all metadata under `.intentundo/`: `config.yml`, `index.sqlite`, `audit.jsonl`, content-addressed `objects/`, YAML `intents/`, JSON `plans/`, validation/rollback `runs/`, and JSON/HTML `reports/`. Add `.intentundo/` to `.gitignore` unless artifacts are intentionally checked in.

See [architecture](docs/architecture.md), [schemas](schemas/README.md), [security](SECURITY.md), and the [Product Service fixture](fixtures/product-service/README.md).

## Current MVP boundary

The deterministic core deliberately fails closed. Dynamic imports, reflection, external side effects, ambiguous same-expression edits, and general natural-language code generation remain proposal-only. Repair currently includes a narrow cache-invalidation recipe; broader deterministic recipes belong behind the same planner interface. This matches the proposal’s rule that an LLM may explain or propose, but never decides PASS/FAIL.

## License

Apache License 2.0. See [LICENSE](LICENSE).
