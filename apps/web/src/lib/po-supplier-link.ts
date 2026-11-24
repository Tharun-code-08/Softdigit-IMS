/**
 * B3.4b: a purchase order payload with the supplier record picked from the list (the list is by name), so the
 * order links to it. A name not in the list is sent as text alone; the server then links it if exactly one
 * supplier's name or code matches.
 */
export function withSupplierLink<P extends object>(payload: P, suppliers: { id: string; supplierName: string }[], name: string | undefined): P & { supplierId?: string } {
  const picked = name ? suppliers.find((s) => s.supplierName === name) : undefined;
  return picked ? { ...payload, supplierId: picked.id } : payload;
}
