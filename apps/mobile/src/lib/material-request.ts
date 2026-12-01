/** Lines of a material request (mobile 3.3, T2): products and quantities only. */
export type RequestLine = { productId: string; label: string; uom: string; quantity: string };

export function addRequestLine(lines: RequestLine[], product: { id: string; productCode: string; description: string; uom: string }): RequestLine[] {
  if (lines.some((l) => l.productId === product.id)) return lines;
  return [...lines, { productId: product.id, label: `${product.productCode} — ${product.description}`, uom: product.uom, quantity: '1' }];
}

export function requestItems(lines: RequestLine[]): { items: { productId: string; quantity: number }[]; problem: null } | { items: null; problem: string } {
  if (!lines.length) return { items: null, problem: 'Add the products you need.' };
  const items = [];
  for (const line of lines) {
    const text = line.quantity.trim();
    if (!/^\d+(\.\d{1,3})?$/.test(text) || Number(text) <= 0) return { items: null, problem: `${line.label}: enter a quantity greater than 0.` };
    items.push({ productId: line.productId, quantity: Number(text) });
  }
  return { items, problem: null };
}
