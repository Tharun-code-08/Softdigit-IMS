import { beforeEach, describe, expect, it, vi } from 'vitest';
import { setupFixture } from '@/test/crm-setup-fixture';
import { api } from './api';
import { crmSetupApi } from './crm-setup-api';

describe('what the page read goes with every write to the draft', () => {
  beforeEach(() => void vi.restoreAllMocks());

  it('saves with the revision and the live version', async () => {
    const put = vi.spyOn(api, 'put').mockResolvedValue({ data: { success: true, data: {} } });
    await crmSetupApi.saveDraft('c1', { revision: 2, basedOn: 3 }, setupFixture());
    expect(put).toHaveBeenCalledWith('/platform/tenants/c1/crm-setup/draft', { revision: 2, basedOn: 3, document: setupFixture() });
  });

  it('discards the revision it read', async () => {
    const del = vi.spyOn(api, 'delete').mockResolvedValue({ data: { success: true, data: {} } });
    await crmSetupApi.discardDraft('c1', 2);
    expect(del).toHaveBeenCalledWith('/platform/tenants/c1/crm-setup/draft', { params: { revision: 2 } });
  });
});
