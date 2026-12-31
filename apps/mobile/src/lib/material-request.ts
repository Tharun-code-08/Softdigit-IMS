/**
 * Lines of a material request, as on the web (apps/web/src/pages/MaterialRequestsPage.tsx): a product, a quantity, its
 * unit and an optional note.
 */
export type RequestLine = { productId: string; label: string; uom: string; quantity: string; notes: string };

/** What the request is for, as the web words it ("To"). */
export const PURPOSES = [
  { value: 'PURCHASE', label: 'Buy' },
  { value: 'TRANSFER', label: 'Move from another shop' },
] as const;

export function addRequestLine(lines: RequestLine[], product: { id: string; productCode: string; description: string; uom: string }): RequestLine[] {
  if (lines.some((l) => l.productId === product.id)) return lines;
  return [...lines, { productId: product.id, label: `${product.productCode} — ${product.description}`, uom: product.uom, quantity: '1', notes: '' }];
}

export type RequestItem = { productId: string; quantity: number; notes?: string };

/** The items to send, or the first problem in the web's words. */
export function requestItems(lines: RequestLine[]): { items: RequestItem[]; problem: null } | { items: null; problem: string } {
  if (!lines.length) return { items: null, problem: 'Add at least one product' };
  const items: RequestItem[] = [];
  for (const line of lines) {
    const text = line.quantity.trim();
    if (!/^\d+(\.\d{1,3})?$/.test(text) || Number(text) <= 0) return { items: null, problem: `${line.label}: every line needs a quantity above zero` };
    items.push({ productId: line.productId, quantity: Number(text), ...(line.notes.trim() ? { notes: line.notes.trim() } : {}) });
  }
  return { items, problem: null };
}

/** The server's rule, as on the web: a request waiting for approval or already ordered can't be cancelled. */
export function canCancelRequest(status: string): boolean {
  return status === 'DRAFT' || status === 'REJECTED' || status === 'APPROVED';
}

/** Whether anything on the request has not been ordered yet. */
export function leftToOrder(items: ReadonlyArray<{ quantity: string | number; orderedQuantity?: string | number }> | undefined): boolean {
  return (items ?? []).some((item) => Number(item.quantity) > Number(item.orderedQuantity ?? 0));
}

/** The first thing to fix on the whole form, or null: the shop first, then the lines. */
export function requestProblem(shopId: string, lines: RequestLine[]): string | null {
  if (!shopId) return 'Choose the shop the goods are for';
  return requestItems(lines).problem;
}
