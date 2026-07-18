import { resolve } from "node:path";
import type { ImpactReport, RepairPlan, ValidationReport } from "./types.js";
import { escapeHtml, writeJson, writeText } from "./utils.js";
import { Store } from "./store.js";

export async function writeImpactReport(store: Store, report: ImpactReport, format: "json" | "html"): Promise<string> {
  const path = resolve(store.meta, "reports", `impact-${report.targetIntent}.${format}`);
  if (format === "json") await writeJson(path, report); else await writeText(path, impactHtml(report)); return path;
}

export async function writePlanReport(store: Store, plan: RepairPlan, validation?: ValidationReport): Promise<string> {
  const path = resolve(store.meta, "reports", `plan-${plan.planId}.html`); await writeText(path, planHtml(plan, validation)); return path;
}

function shell(title: string, body: string): string { return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title>
<style>:root{color-scheme:light dark;--bg:#f7f8fa;--card:#fff;--text:#17202a;--muted:#5d6d7e;--accent:#075985;--border:#d9e2ec}@media(prefers-color-scheme:dark){:root{--bg:#0f172a;--card:#172033;--text:#e5edf5;--muted:#a8b4c2;--accent:#7dd3fc;--border:#334155}}body{margin:0;background:var(--bg);color:var(--text);font:16px/1.5 system-ui,sans-serif}main{max-width:980px;margin:auto;padding:2rem}section{background:var(--card);border:1px solid var(--border);border-radius:12px;padding:1.25rem;margin:1rem 0}h1,h2{line-height:1.2}dt{font-weight:700}dd{margin:0 0 .75rem}code,pre{font:13px/1.45 ui-monospace,monospace}pre{overflow:auto;padding:1rem;border:1px solid var(--border);border-radius:8px}a{color:var(--accent)}.risk{font-weight:800}.muted{color:var(--muted)}table{border-collapse:collapse;width:100%}th,td{text-align:left;border-bottom:1px solid var(--border);padding:.6rem}</style></head><body><main>${body}</main></body></html>`; }

function impactHtml(r: ImpactReport): string { const rows = r.edges.map((e) => `<tr><td>${escapeHtml(e.from)}</td><td>${escapeHtml(e.to)}</td><td>${e.type}</td><td>${escapeHtml(e.evidence.file)}</td><td>${escapeHtml(e.evidence.detail)}</td></tr>`).join("");
  return shell(`Impact ${r.targetIntent}`, `<h1>Intent impact: ${escapeHtml(r.targetIntent)}</h1><p>${escapeHtml(r.title)}</p><section><dl><dt>Risk</dt><dd class="risk">${r.risk} (${r.score})</dd><dt>Recommended strategy</dt><dd>${r.recommendedStrategy}</dd><dt>Direct dependents</dt><dd>${r.directDependents.join(", ") || "None"}</dd><dt>Transitive dependents</dt><dd>${r.transitiveDependents.join(", ") || "None"}</dd><dt>Independent later intents</dt><dd>${r.independentLaterIntents.join(", ") || "None"}</dd></dl></section><section><h2>Dependency evidence</h2><table><thead><tr><th>From</th><th>To</th><th>Type</th><th>File</th><th>Evidence</th></tr></thead><tbody>${rows}</tbody></table></section>`); }

function planHtml(p: RepairPlan, validation?: ValidationReport): string { return shell(`Plan ${p.planId}`, `<h1>Repair plan ${p.planId}</h1><section><dl><dt>Intent</dt><dd>${p.targetIntent}</dd><dt>Strategy</dt><dd>${p.strategy}</dd><dt>Risk</dt><dd class="risk">${p.risk}</dd><dt>Status</dt><dd>${p.status}</dd><dt>Validation</dt><dd>${validation ? (validation.passed ? "PASS" : "FAIL") : "Not run"}</dd></dl></section><section><h2>Candidate patch</h2><pre tabindex="0">${escapeHtml(p.unifiedDiff)}</pre></section>`); }
