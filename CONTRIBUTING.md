# Contributing

Use Node.js 22+ and pnpm. Run `pnpm install`, `pnpm build`, and `pnpm test` before opening a change. Safety changes need both a success test and a fail-closed test that asserts the real working tree remains unchanged.

Open an RFC before changing schema envelopes, operation semantics, risk thresholds, or audit hashing. Good first contributions include a pnpm-specific validator adapter, Mermaid graph export, enum-member inverse support, HTML keyboard/navigation improvements, a transcript adapter, and a React fixture.

Never attach private source, prompts, `.intentundo/objects`, or secret-bearing reports to public issues. By contributing, you agree that your contribution is licensed under Apache-2.0.
