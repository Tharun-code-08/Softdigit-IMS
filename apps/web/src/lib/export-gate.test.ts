import { afterEach, describe, expect, it, vi } from 'vitest';

const toastError = vi.hoisted(() => vi.fn());
vi.mock('sonner', () => ({ toast: { error: toastError } }));
const downloadCsv = vi.hoisted(() => vi.fn());
vi.mock('@/lib/csv', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/lib/csv')>()), downloadCsv }));

import { checkExportAllowed, setExportAllowed } from './export-gate';
import { exportModuleCsv } from './module-csv';
import { exportReportCsv } from './report-csv-export';

const columns = [{ header: 'Name', value: (r: { name: string }) => r.name }];

describe('export gate', () => {
  afterEach(() => {
    setExportAllowed(true);
    toastError.mockReset();
    downloadCsv.mockReset();
  });

  it('allows downloads until the plan says otherwise', () => {
    expect(checkExportAllowed()).toBe(true);
    expect(exportModuleCsv('a.csv', [{ name: 'x' }], columns)).toBe(true);
    expect(downloadCsv).toHaveBeenCalledTimes(1);
    expect(toastError).not.toHaveBeenCalled();
  });

  it('refuses on a plan without exports, says why, and downloads nothing', () => {
    setExportAllowed(false);
    expect(exportModuleCsv('a.csv', [{ name: 'x' }], columns)).toBeNull();
    expect(exportReportCsv('b.csv', [{ name: 'x' }], columns)).toBeNull();
    expect(downloadCsv).not.toHaveBeenCalled();
    expect(toastError).toHaveBeenCalledWith('Downloading reports starts at the Pro plan', expect.objectContaining({ id: 'export-not-in-plan' }));
  });

  it('still tells an empty export apart from a refused one', () => {
    expect(exportReportCsv('b.csv', [], columns)).toBe(false);
  });
});
