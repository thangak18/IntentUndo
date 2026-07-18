# Open formats

Schema version `1` is independent of the CLI package version. Runtime TypeScript definitions live in `packages/core/src/types.ts`; the JSON Schemas in this folder cover interchange envelopes. YAML intent records use the same field names and value constraints as JSON.

Breaking field changes require a new schema version and an RFC. Additive optional fields may be introduced in a minor CLI release.
