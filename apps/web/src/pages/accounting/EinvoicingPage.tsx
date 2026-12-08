import { Link } from 'react-router-dom';
import { PageHeader } from '@/components/shared/page-header';
import { Button } from '@/components/ui/button';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';
import { EinvoicingSection } from './EinvoicingSection';

/**
 * E-invoicing (apps plan S7) at /compliance/gst/einvoicing: GST portal credentials,
 * e-invoicing per GSTIN and every e-invoice with its IRN. Was a section of GST setup.
 */
export function EinvoicingPage() {
  const canEdit = hasPermission(useAuthStore((s) => s.user), 'compliance:write');
  return (
    <div className="space-y-6">
      <PageHeader title="E-invoicing" description="GST portal credentials, e-invoicing for each GSTIN, and every e-invoice with its IRN">
        <Button variant="outline" asChild>
          <Link to="/compliance/gst">GST setup</Link>
        </Button>
      </PageHeader>
      <EinvoicingSection canEdit={canEdit} />
    </div>
  );
}

export default EinvoicingPage;
