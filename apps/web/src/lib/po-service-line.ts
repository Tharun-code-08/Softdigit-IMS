/**
 * PO service lines (fitting, transport, labour): a line without a product. The server books each
 * one against a single placeholder product per shop (code SVC-…, "Service line (PO)"), so what the
 * line is lives in its own description, never in that product.
 */
export const SERVICE_LINE_PRODUCT_DESCRIPTION = 'Service line (PO)';

type LineLike = {
  lineDescription?: string | null;
  lineCategory?: string | null;
  product?: { productCode?: string | null; description?: string | null; category?: string | null } | null;
};

/** The per-shop placeholder product service lines are booked against: never offered as a product to pick. */
export function isServiceLinePlaceholder(product: { description?: string | null }): boolean {
  return product.description === SERVICE_LINE_PRODUCT_DESCRIPTION;
}

export function isPoServiceLine(line: LineLike): boolean {
  if (line.lineCategory?.trim().toLowerCase() === 'service' && line.lineDescription?.trim()) return true;
  return line.product?.description === SERVICE_LINE_PRODUCT_DESCRIPTION;
}

/** What to print for a PO line: a service line shows its own description, a product its code and name. */
export function poLineDisplay(line: LineLike): { code: string; description: string; service: boolean } {
  if (isPoServiceLine(line)) {
    return { code: 'Service', description: line.lineDescription?.trim() || 'Service', service: true };
  }
  return {
    code: line.product?.productCode?.trim() || '',
    description: line.lineDescription?.trim() || line.product?.description?.trim() || '',
    service: false,
  };
}
