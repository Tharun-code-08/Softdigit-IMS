/** "MRP ₹120.00 (incl. of all taxes)" for a product with an MRP (B2.1), else null. Labels print it. */
export function mrpLine(product: { mrp?: number | string | null }): string | null {
  if (product.mrp === null || product.mrp === undefined || product.mrp === '') return null;
  const value = Number(product.mrp);
  return Number.isFinite(value) ? `MRP ₹${value.toFixed(2)} (incl. of all taxes)` : null;
}
