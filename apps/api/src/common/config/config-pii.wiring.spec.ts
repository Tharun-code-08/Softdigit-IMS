import { ConfigAdminService } from '../../modules/config-admin/config-admin.service';
import { ConfigDraftService } from './config-draft.service';
import { configPiiIssues } from './config-pii';
import { ConfigValidationException, compileSnapshot } from './config-snapshot';
import { BUSINESS_TEMPLATES, exportFromSnapshot, templateImport } from './config-transfer';
import { CustomFieldService } from './custom-field.service';

/** Where admins write config: each write path refuses personal data in free text (#172, item 10). */

const EMAIL = 'priya.s@example.com';

async function rejection(promise: Promise<unknown>): Promise<ConfigValidationException> {
  const err = await promise.then(
    () => { throw new Error('expected the write to be refused'); },
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(ConfigValidationException);
  return err as ConfigValidationException;
}

describe('personal data in config writes', () => {
  describe('ConfigDraftService', () => {
    const existing = { id: 'd1', companyId: 'co-1', shopId: null, moduleKey: 'products', enabled: true, revision: 1, config: { label: `Ask ${EMAIL}` } };
    const build = () => {
      const db = {
        shop: { findFirst: jest.fn().mockResolvedValue({ id: 'shop-1' }) },
        tenantModuleConfig: {
          create: jest.fn().mockResolvedValue({ id: 'new' }),
          findFirst: jest.fn().mockResolvedValue(existing),
          updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        },
      };
      return { db, drafts: new ConfigDraftService(db as never) };
    };

    it('refuses a draft whose module label holds an email address, without writing it', async () => {
      const { db, drafts } = build();
      const err = await rejection(
        drafts.create({ companyId: 'co-1', moduleKey: 'products', config: { label: `Ask ${EMAIL}` }, actorId: 'admin' }),
      );
      expect(err.details).toEqual([{ path: 'config.label', message: expect.stringContaining('email address') }]);
      expect(JSON.stringify(err.getResponse())).not.toContain(EMAIL);
      expect(db.tenantModuleConfig.create).not.toHaveBeenCalled();
    });

    it('refuses an update that writes personal data', async () => {
      const { db, drafts } = build();
      await rejection(
        drafts.update({ companyId: 'co-1', id: 'd1', expectedRevision: 1, config: { label: '98765 43210' }, actorId: 'admin' }),
      );
      expect(db.tenantModuleConfig.updateMany).not.toHaveBeenCalled();
    });

    it('still lets an admin disable a draft saved before this check, without re-checking its config', async () => {
      const { db, drafts } = build();
      await drafts.update({ companyId: 'co-1', id: 'd1', expectedRevision: 1, enabled: false, actorId: 'admin' });
      expect(db.tenantModuleConfig.updateMany).toHaveBeenCalled();
    });

    it('accepts an ordinary label', async () => {
      const { db, drafts } = build();
      await drafts.create({ companyId: 'co-1', moduleKey: 'products', config: { label: 'Catalogue' }, actorId: 'admin' });
      expect(db.tenantModuleConfig.create).toHaveBeenCalled();
    });
  });

  describe('CustomFieldService', () => {
    const existing = {
      id: 'f1', companyId: 'co-1', moduleKey: 'products', fieldKey: 'grade', label: `Ask ${EMAIL}`,
      fieldType: 'text', options: null, validation: null, defaultValue: null, required: false, archivedAt: null,
    };
    const build = () => {
      const db = {
        customFieldDefinition: {
          count: jest.fn().mockResolvedValue(0),
          create: jest.fn().mockResolvedValue({ id: 'new' }),
          findFirst: jest.fn().mockResolvedValue(existing),
          update: jest.fn().mockResolvedValue(existing),
        },
      };
      return { db, fields: new CustomFieldService(db as never) };
    };

    it.each([
      ['label', { label: `Contact ${EMAIL}` }, 'label'],
      ['option label', { fieldType: 'select', options: [{ value: 'a', label: 'Call 9876543210' }] }, 'options.0.label'],
      ['default value', { defaultValue: '2345 6789 0124' }, 'defaultValue'],
    ])('refuses personal data in the %s on create', async (_name, extra, path) => {
      const { db, fields } = build();
      const err = await rejection(
        fields.create('co-1', { moduleKey: 'products', fieldKey: 'grade', label: 'Grade', fieldType: 'text', ...extra }),
      );
      expect(err.details).toEqual([expect.objectContaining({ path })]);
      expect(db.customFieldDefinition.create).not.toHaveBeenCalled();
    });

    it('refuses personal data on update', async () => {
      const { db, fields } = build();
      await rejection(fields.update('co-1', 'f1', { label: 'Owner ABCPE1234F' }));
      expect(db.customFieldDefinition.update).not.toHaveBeenCalled();
    });

    it('checks only what an update changes, so a legacy field can still be re-sorted', async () => {
      const { db, fields } = build();
      await fields.update('co-1', 'f1', { sortOrder: 5 });
      expect(db.customFieldDefinition.update).toHaveBeenCalled();
    });
  });

  describe('ConfigAdminService.importDraft', () => {
    const build = () => {
      const publisher = { importDrafts: jest.fn() };
      const admin = new ConfigAdminService({} as never, {} as never, publisher as never, {} as never, {} as never, {} as never, {} as never, {} as never);
      return { admin, publisher };
    };
    /** A valid export of an ordinary config, with one custom field, to inject data into. */
    const file = () => {
      const { snapshot } = compileSnapshot([], new Set(), 0, [
        {
          moduleKey: 'products', fieldKey: 'grade', label: 'Grade', fieldType: 'text', required: false,
          searchable: false, readRoles: [], writeRoles: [], sortOrder: 0,
        },
      ]);
      return JSON.parse(JSON.stringify(exportFromSnapshot(snapshot, new Date('2026-11-17T00:00:00.000Z'))));
    };

    it('refuses a file with personal data in a module, before touching the tenant', async () => {
      const { admin, publisher } = build();
      const upload = file();
      upload.modules.products.config.label = `Ask ${EMAIL}`;
      // importDraft validates synchronously, as it does for a malformed file.
      const err = await rejection(Promise.resolve().then(() => admin.importDraft('co-1', { file: upload }, { id: 'admin' } as never)));
      expect(err.details).toEqual([{ path: 'modules.products.config.label', message: expect.stringContaining('email address') }]);
      expect(publisher.importDrafts).not.toHaveBeenCalled();
    });

    it('refuses a file with personal data in a custom field', async () => {
      const { admin, publisher } = build();
      const upload = file();
      upload.customFields.products[0].label = 'Call 9876543210';
      // importDraft validates synchronously, as it does for a malformed file.
      const err = await rejection(Promise.resolve().then(() => admin.importDraft('co-1', { file: upload }, { id: 'admin' } as never)));
      expect(err.details).toEqual([expect.objectContaining({ path: 'customFields.products.grade.label' })]);
      expect(publisher.importDrafts).not.toHaveBeenCalled();
    });
  });

  it('the shipped business templates hold no personal data', () => {
    for (const template of BUSINESS_TEMPLATES) {
      const draft = templateImport(template);
      expect(draft.modules.flatMap((row) => configPiiIssues(row.config, `${template.key}.${row.moduleKey}`))).toEqual([]);
    }
  });
});
