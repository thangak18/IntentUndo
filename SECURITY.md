# Security policy

Please report vulnerabilities privately to the maintainers rather than opening a public issue. Include the CLI version, platform, minimal sanitized reproduction, and whether source disclosure or workspace mutation occurred.

IntentUndo runs with the developer’s filesystem permissions. Prompt text is data and is never executed. Only commands explicitly present in `.intentundo/config.yml` validation profiles run. Source and prompts stay local; the MVP has no LLM or telemetry client. Validation sets npm offline mode, uses a temporary candidate workspace, limits files/changed lines, enforces timeouts, verifies object hashes, checks the pre-apply workspace hash, and fails closed on ambiguity.

Tests can still contain side effects available to the local user. Run untrusted repositories in an OS/container sandbox; the temporary-directory boundary is not an operating-system security boundary.
