import { BadRequestException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { BUILTIN_CONDITIONS } from '../workflow-engine/plugins/condition-registry';
import { CUSTOM_FIELD_MODULES } from './custom-fields';
import { MODULE_REGISTRY, isModuleKey, type ModuleKey } from './module-registry';

type FormFieldInput = { fieldKey: string; width?: number; required?: boolean; readOnly?: boolean; defaultValue?: unknown; validation?: unknown; visibility?: unknown; sortOrder?: number };
type FormInput = { moduleKey: string; formKey: string; label: string; sections: Array<{ sectionKey: string; label: string; sortOrder?: number; layout?: string; fields: FormFieldInput[] }>; rules?: Array<{ ruleKey: string; condition: unknown; effect: unknown; sortOrder?: number }> };

const FORBIDDEN_KEYS = /^(script|expression|javascript|on[a-z]+|html|markup)$/i;
const FIELD_KEY = /^[a-z][a-zA-Z0-9_.-]{0,79}$/;
const safeObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

@Injectable()
export class FormStudioService {
  constructor(private readonly prisma: PrismaService) {}

  async list(companyId: string, moduleKey?: string) {
    return this.prisma.formDefinition.findMany({ where: { companyId, ...(moduleKey ? { moduleKey } : {}) }, orderBy: [{ moduleKey: 'asc' }, { formKey: 'asc' }], include: { versions: { where: { status: 'PUBLISHED' }, orderBy: { version: 'desc' }, take: 1, select: { version: true, publishedAt: true } } } });
  }

  async get(companyId: string, moduleKey: string, formKey: string, version?: number) {
    const definition = await this.prisma.formDefinition.findFirst({ where: { companyId, moduleKey, formKey }, include: { versions: { where: { ...(version ? { version } : { status: 'PUBLISHED' }) }, orderBy: { version: 'desc' }, take: 1, include: { sections: { orderBy: { sortOrder: 'asc' }, include: { fields: { orderBy: { sortOrder: 'asc' } } } }, rules: { orderBy: { sortOrder: 'asc' } } } } } });
    if (!definition || definition.versions.length === 0) throw new NotFoundException('Form definition not found');
    return { ...definition, version: definition.versions[0] };
  }

  async validate(companyId: string, input: unknown) {
    const value = this.parse(input);
    const errors: Array<{ path: string; message: string }> = [];
    if (!isModuleKey(value.moduleKey) || !CUSTOM_FIELD_MODULES.includes(value.moduleKey as never)) errors.push({ path: 'moduleKey', message: 'This module does not support visual forms' });
    const allowed = new Set<string>([...(isModuleKey(value.moduleKey) ? MODULE_REGISTRY[value.moduleKey as ModuleKey].customizableFields : []), ...(isModuleKey(value.moduleKey) ? MODULE_REGISTRY[value.moduleKey as ModuleKey].lockedMandatoryFields : [])]);
    const custom = await this.prisma.customFieldDefinition.findMany({ where: { companyId, moduleKey: value.moduleKey, archivedAt: null }, select: { fieldKey: true } });
    for (const field of custom) allowed.add(field.fieldKey);
    const seen = new Set<string>();
    value.sections.forEach((section, si) => {
      if (!section.sectionKey.trim()) errors.push({ path: 'sections.' + si + '.sectionKey', message: 'Section key is required' });
      section.fields.forEach((field, fi) => {
        const path = 'sections.' + si + '.fields.' + fi;
        if (!FIELD_KEY.test(field.fieldKey)) errors.push({ path: path + '.fieldKey', message: 'Field key is invalid' });
        if (seen.has(field.fieldKey)) errors.push({ path: path + '.fieldKey', message: 'Field may appear only once' });
        seen.add(field.fieldKey);
        if (!allowed.has(field.fieldKey)) errors.push({ path: path + '.fieldKey', message: 'Unknown field key' });
        if (!Number.isInteger(field.width) || (field.width ?? 12) < 1 || (field.width ?? 12) > 12) errors.push({ path: path + '.width', message: 'Width must be an integer from 1 to 12' });
        this.assertNoExecutable(field.visibility, path + '.visibility', errors);
        this.assertCondition(field.visibility, path + '.visibility', errors);
      });
    });
    for (const [i, rule] of (value.rules ?? []).entries()) {
      this.assertNoExecutable(rule.condition, 'rules.' + i + '.condition', errors);
      this.assertCondition(rule.condition, 'rules.' + i + '.condition', errors);
      this.assertNoExecutable(rule.effect, 'rules.' + i + '.effect', errors);
    }
    for (const required of isModuleKey(value.moduleKey) ? MODULE_REGISTRY[value.moduleKey as ModuleKey].lockedMandatoryFields : []) if (!seen.has(required)) errors.push({ path: 'sections', message: 'Core mandatory field "' + required + '" must be present' });
    return { valid: errors.length === 0, errors, value };
  }

  async publish(companyId: string, input: unknown) {
    const result = await this.validate(companyId, input);
    if (!result.valid) throw new UnprocessableEntityException({ code: 'FORM_INVALID', message: 'Form configuration is invalid', details: result.errors });
    const value = result.value;
    return this.prisma.$transaction(async (tx) => {
      const definition = await tx.formDefinition.upsert({ where: { companyId_moduleKey_formKey: { companyId, moduleKey: value.moduleKey, formKey: value.formKey } }, create: { companyId, moduleKey: value.moduleKey, formKey: value.formKey, label: value.label, latestVersion: 0 }, update: { label: value.label } });
      const version = definition.latestVersion + 1;
      const row = await tx.formVersion.create({ data: { definitionId: definition.id, version, status: 'PUBLISHED', schema: value as unknown as Prisma.InputJsonValue, publishedAt: new Date() } });
      for (const section of value.sections) {
        const created = await tx.formSection.create({ data: { versionId: row.id, sectionKey: section.sectionKey, label: section.label, sortOrder: section.sortOrder ?? 0, layout: section.layout ?? 'section' } });
        if (section.fields.length) await tx.formField.createMany({ data: section.fields.map((field) => ({ sectionId: created.id, fieldKey: field.fieldKey, width: field.width ?? 12, required: field.required ?? false, readOnly: field.readOnly ?? false, defaultValue: field.defaultValue as Prisma.InputJsonValue | undefined, validation: field.validation as Prisma.InputJsonValue | undefined, visibility: field.visibility as Prisma.InputJsonValue | undefined, sortOrder: field.sortOrder ?? 0 })) });
      }
      for (const rule of value.rules ?? []) await tx.formRule.create({ data: { versionId: row.id, ruleKey: rule.ruleKey, condition: rule.condition as Prisma.InputJsonValue, effect: rule.effect as Prisma.InputJsonValue, sortOrder: rule.sortOrder ?? 0 } });
      await tx.formDefinition.update({ where: { id: definition.id }, data: { latestVersion: version } });
      return { definitionId: definition.id, version, status: row.status };
    });
  }

  async rollback(companyId: string, moduleKey: string, formKey: string, version: number) {
    const source = await this.get(companyId, moduleKey, formKey, version);
    return this.publish(companyId, source.version.schema);
  }

  private parse(input: unknown): FormInput {
    if (!safeObject(input) || typeof input.moduleKey !== 'string' || typeof input.formKey !== 'string' || typeof input.label !== 'string' || !Array.isArray(input.sections)) throw new BadRequestException('Form requires moduleKey, formKey, label and sections');
    return input as unknown as FormInput;
  }
  private assertNoExecutable(value: unknown, path: string, errors: Array<{ path: string; message: string }>) {
    if (!safeObject(value)) return;
    for (const [key, child] of Object.entries(value)) {
      if (FORBIDDEN_KEYS.test(key)) errors.push({ path: path + '.' + key, message: 'Executable expressions and markup are not allowed' });
      this.assertNoExecutable(child, path + '.' + key, errors);
    }
  }
  private assertCondition(value: unknown, path: string, errors: Array<{ path: string; message: string }>) {
    if (value === undefined || value === null) return;
    if (!safeObject(value) || typeof value.type !== 'string' || !BUILTIN_CONDITIONS.some((condition) => condition.type === value.type)) errors.push({ path, message: 'Unsupported condition; use the registered safe condition vocabulary' });
  }
}
