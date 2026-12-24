import type { ReactNode } from 'react';
import { Card, CardTitle } from '../ui/basics';

export type Row = [label: string, value: ReactNode];

/** A card with one line for each fact. What is empty says None. */
export function Details({ title, rows, children }: { title: string; rows: Row[]; children?: ReactNode }) {
  return (
    <Card>
      <CardTitle>{title}</CardTitle>
      <dl>
        {rows.map(([label, value]) => (
          <div key={label} className="flex items-start justify-between gap-4 border-t border-hr-pressed px-4 py-3">
            <dt className="hr-sub shrink-0 text-hr-muted">{label}</dt>
            <dd className="hr-sub-strong min-w-0 break-words text-right">{value || 'None'}</dd>
          </div>
        ))}
      </dl>
      {children}
    </Card>
  );
}
