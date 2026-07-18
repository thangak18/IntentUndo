import type { CacheMetrics } from "./contracts.js";

export class AlertService {
  constructor(private metrics: CacheMetrics) {}
  shouldAlert(): boolean { return this.metrics.hitRate() < 0.6; }
}
