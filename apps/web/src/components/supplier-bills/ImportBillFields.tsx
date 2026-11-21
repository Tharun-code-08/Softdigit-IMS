/**
 * Whether a supplier bill is an import (accounting roadmap slice 9.4), with what that means for its GST: goods from
 * abroad carry none (the IGST is paid at customs, on the bill of entry), and services from abroad are under reverse
 * charge (an import of services, GSTR-3B 4(A)(2)).
 */
export function ImportBillFields({ isImport, reverseCharge, onChange }: { isImport: boolean; reverseCharge: boolean; onChange: (next: boolean) => void }) {
  return (
    <div className="space-y-1">
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" className="mt-0.5 h-4 w-4" checked={isImport} onChange={(e) => onChange(e.target.checked)} aria-label="Supplier outside India (an import)" />
        <span>
          Supplier outside India <span className="text-muted-foreground">(an import: its GST is IGST)</span>
        </span>
      </label>
      {isImport ? (
        <p className="pl-6 text-xs text-muted-foreground" data-testid="import-bill-note">
          {reverseCharge
            ? 'An import of services: you pay the IGST under reverse charge. It is in GSTR-3B 3.1(d), and its credit in 4(A)(2).'
            : 'An import of goods: the supplier charges no GST. The IGST and customs duty are paid at customs: record them on the bill of entry once the goods clear.'}
        </p>
      ) : null}
    </div>
  );
}
