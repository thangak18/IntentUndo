export interface CachePort {
  get<T>(key: string): Promise<T | undefined>;
  set<T>(key: string, value: T): Promise<void>;
  delete(key: string): Promise<void>;
}

export interface CacheMetrics {
  hit(): void;
  miss(): void;
  hitRate(): number;
}
