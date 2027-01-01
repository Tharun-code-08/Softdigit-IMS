import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Download } from '@/components/ui/icons';
import { useCrmAccess } from '../access';
import { saveCsv } from '../export-list';
import { useSetup } from '../hooks';

/** The list as it is filtered now, as a file. Only for who may export, and while the shop has it switched on. */
export function ExportButton({ of, params }: { of: 'deals' | 'people'; params: object }) {
  const access = useCrmAccess();
  const on = useSetup().data?.document.features.export;
  const [busy, setBusy] = useState(false);
  if (!access.export || !on) return null;
  const save = async () => {
    setBusy(true);
    try {
      await saveCsv(`/crm/${of}/export`, params, `${of}.csv`, 'Could not export the list');
      toast.success('List exported');
    } catch (error) {
      toast.error((error as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return <Button type="button" variant="outline" loading={busy} onClick={() => void save()}><Download aria-hidden="true" /> Export</Button>;
}
