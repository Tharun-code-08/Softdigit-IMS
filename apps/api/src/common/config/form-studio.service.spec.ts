import { FormStudioService } from './form-studio.service';

const COMPANY = '11111111-1111-4111-8111-111111111111';
const base = (over: Record<string, unknown> = {}) => ({
  moduleKey: 'products', formKey: 'product', label: 'Product',
  sections: [{ sectionKey: 'general', label: 'General', fields: [
    { fieldKey: 'productCode', width: 6, required: true },
    { fieldKey: 'description', width: 6, required: true },
    { fieldKey: 'uom', width: 6, required: true },
    { fieldKey: 'category', width: 6, required: true },
  ] }], rules: [], ...over,
});

describe('FormStudioService', () => {
  const prisma = {
    customFieldDefinition: { findMany: jest.fn(async () => []) },
    formDefinition: { findMany: jest.fn(), findFirst: jest.fn(), upsert: jest.fn(), update: jest.fn() },
    formVersion: { create: jest.fn() }, formSection: { create: jest.fn() }, formField: { createMany: jest.fn() }, formRule: { create: jest.fn() },
    $transaction: jest.fn(),
  };
  const service = new FormStudioService(prisma as never);
  beforeEach(() => jest.clearAllMocks());

  it('rejects unknown fields and unsupported executable conditions', async () => {
    const result = await service.validate(COMPANY, base({ sections: [{ sectionKey: 'general', label: 'General', fields: [{ fieldKey: 'unknownField', width: 6, visibility: { type: 'invoice.paid', script: 'alert(1)' } }] }] }));
    expect(result.valid).toBe(false);
    expect(result.errors.map((error) => error.message)).toEqual(expect.arrayContaining(['Unknown field key', 'Executable expressions and markup are not allowed', 'Core mandatory field "productCode" must be present']));
  });

  it('accepts a safe layout and keeps mandatory core fields present', async () => {
    const result = await service.validate(COMPANY, base({ sections: [{ sectionKey: 'general', label: 'General', fields: [
      { fieldKey: 'productCode', width: 12, required: true }, { fieldKey: 'description', width: 12, required: true }, { fieldKey: 'uom', width: 6, required: true }, { fieldKey: 'category', width: 6, required: true },
    ] }] }));
    expect(result.valid).toBe(true);
  });
});
