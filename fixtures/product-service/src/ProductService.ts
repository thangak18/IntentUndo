import type { CacheMetrics, CachePort } from "./contracts.js";
import { ProductNotFoundException, toResponse, type Product, type ProductResponse } from "./product.js";

export interface ProductRepository {
  findById(id: number): Promise<Product | undefined>;
  update(id: number, input: Partial<Product>): Promise<Product>;
}

export class ProductService {
  constructor(private repository: ProductRepository, private cache: CachePort, private metrics: CacheMetrics) {}

  async findById(productId: number): Promise<ProductResponse> {
    const cached = await this.cache.get<ProductResponse>(`product:${productId}`);
    if (cached) { this.metrics.hit(); return cached; }
    this.metrics.miss();
    const product = await this.repository.findById(productId);
    if (!product) throw new ProductNotFoundException(productId);
    const response = toResponse(product);
    await this.cache.set(`product:${productId}`, response);
    return response;
  }

  // Deliberate TC-04 defect: the recorded I-001 implementation forgot cache invalidation.
  async update(id: number, input: Partial<Product>): Promise<Product> {
    return this.repository.update(id, input);
  }
}
