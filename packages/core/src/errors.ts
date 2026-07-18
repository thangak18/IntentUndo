export class IntentUndoError extends Error {
  constructor(message: string, public readonly exitCode: number) { super(message); this.name = "IntentUndoError"; }
}

export const ExitCode = {
  SUCCESS: 0,
  INVALID: 2,
  DEPENDENCY_CONFLICT: 3,
  PATCH_FAILED: 4,
  VALIDATION_FAILED: 5,
  WORKSPACE_MISMATCH: 6,
  INTERNAL: 10
} as const;
