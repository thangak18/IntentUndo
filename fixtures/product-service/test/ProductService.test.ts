import { describe, expect, it, vi } from "vitest";
import { ProductService } from "../src/ProductService.js";
import { ProductNotFoundException } from "../src/product.js";

describe("ProductService", () => {
  it("keeps DTO and exception behavior independent of caching", async () => {
    const repository = { findById: vi.fn(async () => ({ id: 1, name: "Keyboard" })), update: vi.fn() };
    const cache = { get: vi.fn(async () => undefined), set: vi.fn(), delete: vi.fn() };
    const metrics = { hit: vi.fn(), miss: vi.fn(), hitRate: () => 1 };
    await expect(new ProductService(repository, cache, metrics).findById(1)).resolves.toEqual({ id: 1, displayName: "Keyboard" });
    repository.findById.mockResolvedValueOnce(undefined as never);
    await expect(new ProductService(repository, cache, metrics).findById(2)).rejects.toBeInstanceOf(ProductNotFoundException);
  });
});
