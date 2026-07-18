export interface Product { id: number; name: string }
export interface ProductResponse { id: number; displayName: string }

export class ProductNotFoundException extends Error {
  constructor(id: number) { super(`Product ${id} was not found`); }
}

export const toResponse = (product: Product): ProductResponse => ({ id: product.id, displayName: product.name });
