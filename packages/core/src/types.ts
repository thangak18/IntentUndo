export type IntentState = "RECORDING" | "RECORDED" | "ANALYZED" | "PLANNED" | "APPLIED" | "SUPERSEDED" | "REMOVED" | "CONFLICTED";
export type Strategy = "remove" | "repair" | "cascade" | "migrate";
export type Risk = "LOW" | "MEDIUM" | "HIGH";
export type OperationKind = "ADD_FILE" | "DELETE_FILE" | "MODIFY_FILE";
export type EdgeType = "IMPORTS" | "CALLS" | "USES_TYPE" | "CONFIGURES" | "TESTS" | "TOUCHES_SAME_NODE" | "GENERATED_FROM";

export interface SnapshotEntry { hash: string; mode?: number }
export type Snapshot = Record<string, SnapshotEntry>;

export interface SymbolEvidence {
  id: string;
  name: string;
  kind: string;
  file: string;
  line: number;
  signatureHash: string;
}

export interface ChangeOperation {
  id: string;
  kind: OperationKind;
  path: string;
  beforeHash?: string;
  afterHash?: string;
  addedLines: number;
  removedLines: number;
  symbolsAdded: SymbolEvidence[];
  symbolsRemoved: SymbolEvidence[];
  symbolsTouched: SymbolEvidence[];
  imports: string[];
  calls: string[];
  types: string[];
  configKeys: string[];
  unifiedDiff: string;
}

export interface IntentRecord {
  version: 1;
  intentId: string;
  title: string;
  prompt: string;
  agent: string;
  sessionId: string;
  startedAt: string;
  endedAt?: string;
  baseGitHead: string | null;
  state: IntentState;
  before: Snapshot;
  after?: Snapshot;
  operations: ChangeOperation[];
  validationProfile: string;
  validationBaseline?: ValidationReport;
}

export interface DependencyEdge {
  from: string;
  to: string;
  type: EdgeType;
  required: boolean;
  evidence: { file: string; symbol?: string; detail: string };
}

export interface DependencyGraph { version: 1; generatedAt: string; nodes: string[]; edges: DependencyEdge[] }

export interface ImpactReport {
  version: 1;
  targetIntent: string;
  title: string;
  risk: Risk;
  score: number;
  directDependents: string[];
  transitiveDependents: string[];
  independentLaterIntents: string[];
  conflicts: Array<{ class: "C0" | "C1" | "C2" | "C3" | "C4"; intent?: string; file: string; detail: string }>;
  recommendedStrategy: string;
  affectedFiles: string[];
  edges: DependencyEdge[];
  workspaceHash: string;
}

export interface PlanOperation { path: string; beforeHash?: string; afterHash?: string; contentHash?: string; action: "write" | "delete"; evidence: string }
export interface RepairPlan {
  version: 1;
  planId: string;
  targetIntent: string;
  strategy: Strategy;
  issue?: string;
  preserveContracts: string[];
  createdAt: string;
  status: "PROPOSED" | "VALIDATED" | "APPLIED" | "VALIDATION_FAILED" | "ROLLED_BACK";
  risk: Risk;
  score: number;
  workspaceHash: string;
  affectedIntents: string[];
  operations: PlanOperation[];
  unifiedDiff: string;
}

export interface ValidationGate { name: string; command: string; status: "PASS" | "FAIL" | "TIMEOUT" | "SKIP"; exitCode?: number; durationMs: number; stdout: string; stderr: string }
export interface ValidationReport { version: 1; passed: boolean; startedAt: string; finishedAt: string; gates: ValidationGate[] }

export interface IntentUndoConfig {
  version: 1;
  include: string[];
  exclude: string[];
  maxFiles: number;
  maxChangedLines: number;
  network: boolean;
  validation: { defaultProfile: string; profiles: Record<string, { commands: string[]; timeoutMs: number; allowedFiles: string[] }> };
}

export interface AuditEvent { version: 1; id: string; at: string; action: string; actor: string; target?: string; data: Record<string, unknown>; previousHash: string | null; hash: string }
