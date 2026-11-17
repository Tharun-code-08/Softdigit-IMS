import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { documentPath } from '@/lib/apps/document-links';
import { cn } from '@/lib/cn';

/**
 * A report row's document number, linked to the document's page when it has one (apps plan S12).
 * A source with no page (opening entries, period closing, system vouchers) stays plain text.
 */
export function DocumentLink({ sourceType, sourceId, className, children }: { sourceType: string | null | undefined; sourceId: string | null | undefined; className?: string; children: ReactNode }) {
  const to = documentPath(sourceType, sourceId);
  if (!to) return <span className={className}>{children}</span>;
  return (
    <Link to={to} className={cn('text-primary hover:underline', className)} onClick={(e) => e.stopPropagation()}>
      {children}
    </Link>
  );
}
