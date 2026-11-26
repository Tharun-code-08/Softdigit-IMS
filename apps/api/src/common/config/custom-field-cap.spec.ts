import { compileSnapshot, ConfigValidationException, type CustomFieldDraft } from './config-snapshot';
import { CustomFieldService } from './custom-field.service';
import { MAX_CUSTOM_FIELDS_PER_MODULE } from './custom-fields';

const field = (index: number, moduleKey = 'products'): CustomFieldDraft => ({
  moduleKey,
  fieldKey: `f_${index}`,
  label: `Field ${index}`,
  fieldType: 'text',
  required: false,
  searchable: false,
  readRoles: [],
  writeRoles: [],
  sortOrder: index,
});
const fields = (count: number, moduleKey = 'products') => Array.from({ length: count }, (_, i) => field(i, moduleKey));

describe('custom field cap per module', () => {
  describe('compileSnapshot (publish and import)', () => {
    it('accepts exactly the limit', () => {
      const { issues } = compileSnapshot([], new Set(), 0, fields(MAX_CUSTOM_FIELDS_PER_MODULE));
      expect(issues).toEqual([]);
    });

    it('reports a module over the limit', () => {
      const { issues } = compileSnapshot([], new Set(), 0, fields(MAX_CUSTOM_FIELDS_PER_MODULE + 1));
      expect(issues).toEqual([expect.objectContaining({ path: 'customFields.products' })]);
    });

    it('counts each module on its own', () => {
      const drafts = [...fields(MAX_CUSTOM_FIELDS_PER_MODULE, 'products'), ...fields(MAX_CUSTOM_FIELDS_PER_MODULE, 'customers')];
      expect(compileSnapshot([], new Set(), 0, drafts).issues).toEqual([]);
    });
  });

  describe('CustomFieldService', () => {
    const body = { moduleKey: 'products', fieldKey: 'grade', label: 'Grade', fieldType: 'text' };
    const build = (active: number, plan: 'TRIAL' | 'PRO' | 'PLUS' = 'PLUS') => {
      const db = {
        company: { findUnique: jest.fn().mockResolvedValue({ subscriptionPlan: plan }) },
        customFieldDefinition: {
          count: jest.fn().mockResolvedValue(active),
          create: jest.fn().mockResolvedValue({ id: 'new' }),
          findFirst: jest.fn().mockResolvedValue({ id: 'old', companyId: 'co-1', moduleKey: 'products', archivedAt: new Date() }),
          update: jest.fn().mockResolvedValue({ id: 'old' }),
        },
      };
      return { db, service: new CustomFieldService(db as never) };
    };

    it('creates while the module has room, counting only its active fields', async () => {
      const { db, service } = build(MAX_CUSTOM_FIELDS_PER_MODULE - 1);
      await expect(service.create('co-1', body)).resolves.toEqual({ id: 'new' });
      expect(db.customFieldDefinition.count).toHaveBeenCalledWith({
        where: { companyId: 'co-1', moduleKey: 'products', archivedAt: null },
      });
    });

    it('caps each plan: 5 fields a module on the trial, 20 on Pro', async () => {
      for (const [plan, limit] of [['TRIAL', 5], ['PRO', 20]] as const) {
        await expect(build(limit - 1, plan).service.create('co-1', body)).resolves.toEqual({ id: 'new' });
        const { db, service } = build(limit, plan);
        await expect(service.create('co-1', body)).rejects.toMatchObject({
          response: { code: 'PLAN_LIMIT_REACHED', details: { limit, plan, moduleKey: 'products' } },
        });
        expect(db.customFieldDefinition.create).not.toHaveBeenCalled();
      }
    });

    it('refuses to create a field once the module is full', async () => {
      const { db, service } = build(MAX_CUSTOM_FIELDS_PER_MODULE);
      await expect(service.create('co-1', body)).rejects.toBeInstanceOf(ConfigValidationException);
      expect(db.customFieldDefinition.create).not.toHaveBeenCalled();
    });

    it('refuses to restore an archived field into a full module', async () => {
      const { db, service } = build(MAX_CUSTOM_FIELDS_PER_MODULE);
      await expect(service.setArchived('co-1', 'old', false)).rejects.toBeInstanceOf(ConfigValidationException);
      expect(db.customFieldDefinition.update).not.toHaveBeenCalled();
    });

    it('still lets a field be archived in a full module', async () => {
      const { db, service } = build(MAX_CUSTOM_FIELDS_PER_MODULE);
      db.customFieldDefinition.findFirst.mockResolvedValue({ id: 'old', companyId: 'co-1', moduleKey: 'products', archivedAt: null });
      await expect(service.setArchived('co-1', 'old', true)).resolves.toMatchObject({ after: { id: 'old' } });
      expect(db.customFieldDefinition.count).not.toHaveBeenCalled();
    });
  });
});
