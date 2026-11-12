import { ConflictException } from '@nestjs/common';
import { CustomFieldService, customFieldHasValues } from './custom-field.service';
import { CUSTOM_FIELD_TABLES } from './custom-fields';

describe('custom field lifecycle tenant isolation', () => {
  it.each(Object.entries(CUSTOM_FIELD_TABLES))('%s checks values only inside the target tenant', async (moduleKey, table) => {
    const query = jest.fn().mockResolvedValue([{ found: false }]);
    await expect(customFieldHasValues({ $queryRawUnsafe: query }, 'tenant-a', moduleKey, 'grade')).resolves.toBe(false);
    expect(query).toHaveBeenCalledWith(expect.stringContaining(`FROM "${table}"`), 'grade', 'tenant-a');
    expect(query.mock.calls[0][0]).toContain('company_id = $2::uuid');
  });

  it.each([
    ['products', 'company_id = $2::uuid'],
    ['suppliers', 'company_id = $2::uuid'],
    ['customers', 'shop_id IN (SELECT id FROM shops WHERE company_id = $2::uuid)'],
    ['invoices', 'shop_id IN (SELECT id FROM shops WHERE company_id = $2::uuid)'],
  ])('%s filters on the column it actually has', async (moduleKey, filter) => {
    const query = jest.fn().mockResolvedValue([{ found: false }]);
    await customFieldHasValues({ $queryRawUnsafe: query }, 'tenant-a', moduleKey, 'grade');
    expect(query.mock.calls[0][0]).toContain(`AND ${filter}`);
  });

  it('blocks a type change before updating a definition when values exist', async () => {
    const update = jest.fn();
    const db = {
      customFieldDefinition: {
        findFirst: jest.fn().mockResolvedValue({ id: 'definition', companyId: 'tenant-a', moduleKey: 'products', fieldKey: 'grade', label: 'Grade', fieldType: 'text', archivedAt: null }),
        update,
      },
      $queryRawUnsafe: jest.fn().mockResolvedValue([{ found: true }]),
    };
    const service = new CustomFieldService(db as never);
    await expect(service.update('tenant-a', 'definition', { fieldType: 'number' })).rejects.toBeInstanceOf(ConflictException);
    expect(update).not.toHaveBeenCalled();
  });
});
