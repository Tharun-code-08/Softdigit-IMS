import { randomBytes } from 'node:crypto';
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AuditAction, type CrmForm, type Prisma } from '@prisma/client';
import { toDataURL } from 'qrcode';
import { AttachmentStorage } from '../../../common/storage/attachment-storage';
import type { RequestUser } from '../../../common/types/request-user';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { assertCrmShop } from '../access/crm-access';
import { LeadsService } from '../leads/leads.service';
import { marketplaceOf } from '../marketplaces/registry';
import { formContentSchema, type FormContent, type Typed } from './form-content';
import type { FormDto } from './forms.dto';
import { hashOf, PublicFormsService } from './public-forms.service';

/** Without letters and digits that are read for one another. */
const CODE_LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const waCode = () => Array.from(randomBytes(6), (byte) => CODE_LETTERS[byte % CODE_LETTERS.length]).join('');

/** Lead forms of a company (#1092), and what was sent in with a lead. */
@Injectable()
export class FormsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly leads: LeadsService,
    private readonly doors: PublicFormsService,
    private readonly storage: AttachmentStorage,
    private readonly audit: AuditService,
    private readonly config: ConfigService,
  ) {}

  private async scoped(user: RequestUser) {
    const { scope, setup } = await this.leads.open(user);
    // The form behind a booking page is that page's own.
    return { scope, setup, where: { companyId: scope.companyId, bookingPage: null, ...(scope.company ? {} : { shopId: { in: scope.shopIds } }) } satisfies Prisma.CrmFormWhereInput };
  }

  private async one(user: RequestUser, id: string): Promise<CrmForm> {
    const { where } = await this.scoped(user);
    const form = await this.prisma.crmForm.findFirst({ where: { ...where, id } });
    if (!form) throw new NotFoundException('Form not found');
    return form;
  }

  async list(user: RequestUser) {
    const { scope, setup, where } = await this.scoped(user);
    const forms = await this.prisma.crmForm.findMany({ where, orderBy: { createdAt: 'desc' }, take: 100 });
    const ids = forms.map((form) => form.id);
    const [versions, counts, account] = await Promise.all([
      this.prisma.crmFormVersion.findMany({ where: { companyId: scope.companyId, OR: forms.map((form) => ({ formId: form.id, version: form.version })) } }),
      this.prisma.crmSubmission.groupBy({ by: ['formId', 'state', 'isTest'], where: { companyId: scope.companyId, formId: { in: ids } }, _count: { _all: true } }),
      setup.features.inbox ? this.prisma.channelAccount.findFirst({ where: { companyId: scope.companyId, channel: 'WHATSAPP', status: 'ACTIVE' }, select: { displayPhone: true } }) : null,
    ]);
    const number = account?.displayPhone?.replace(/\D/g, '');
    const total = (formId: string, test: (row: (typeof counts)[number]) => boolean) => counts.filter((row) => row.formId === formId && test(row)).reduce((sum, row) => sum + row._count._all, 0);
    return {
      /** Where this server is reached from outside, when it differs from where the web app asks. */
      base: this.config.get<string>('PUBLIC_API_URL')?.trim().replace(/\/$/, '') || null,
      protection: this.doors.siteKey() !== null,
      files: this.doors.filesPossible(),
      doors: { forms: setup.features.forms, hooks: setup.features.hooks, googleLeads: setup.features.googleLeads },
      sources: setup.sources.filter((source) => source.active).map(({ key, name }) => ({ key, name })),
      forms: forms.map((form) => ({
        id: form.id,
        name: form.name,
        shopId: form.shopId,
        sourceKey: form.sourceKey,
        campaign: form.campaign,
        active: form.active,
        content: versions.find((row) => row.formId === form.id)!.content as unknown as FormContent,
        path: `/api/v1/public/crm/forms/${form.publicKey}`,
        hookSet: form.hookHash !== null,
        googleSet: form.googleHash !== null,
        whatsappLink: number && setup.features.forms ? `https://wa.me/${number}?text=${encodeURIComponent(`Hello, I would like to know more. (ref ${form.waCode})`)}` : null,
        received: total(form.id, (row) => !row.isTest),
        waiting: total(form.id, (row) => row.state === 'NEW'),
        failed: total(form.id, (row) => row.state === 'FAILED'),
        tests: total(form.id, (row) => row.isTest),
      })),
    };
  }

  private async checked(user: RequestUser, dto: FormDto) {
    const { scope, setup } = await this.scoped(user);
    assertCrmShop(scope, dto.shopId);
    const parsed = formContentSchema.safeParse(dto.content);
    if (!parsed.success) throw new BadRequestException(`Please check the form: ${parsed.error.issues.slice(0, 3).map((issue) => `${issue.path.join('.')} ${issue.message}`).join('; ')}`);
    const sourceKey = dto.sourceKey ?? 'website';
    if (!setup.sources.some((source) => source.key === sourceKey && source.active)) throw new BadRequestException('Choose a source that is switched on');
    if (dto.active && this.doors.siteKey() === null) throw new BadRequestException('A form can be opened only with spam protection, which is not set up on this server yet');
    if (parsed.data.askFiles && !this.doors.filesPossible()) throw new BadRequestException('Files cannot be asked for: the virus scanner is not set up on this server');
    return {
      companyId: scope.companyId,
      content: parsed.data,
      data: { name: dto.name.trim(), shopId: dto.shopId, sourceKey, campaign: dto.campaign?.trim() || null, active: dto.active },
    };
  }

  async create(user: RequestUser, dto: FormDto) {
    const { companyId, content, data } = await this.checked(user, dto);
    if ((await this.prisma.crmForm.count({ where: { companyId, bookingPage: null } })) >= 100) throw new BadRequestException('A company can have 100 forms. Change one of them instead.');
    const form = await this.prisma.crmForm.create({
      data: { ...data, companyId, publicKey: randomBytes(24).toString('base64url'), waCode: waCode(), createdById: user.id, versions: { create: { companyId, version: 1, content: content as unknown as Prisma.InputJsonValue, createdById: user.id } } },
    });
    await this.log(user, form.id, AuditAction.CREATE, { name: form.name });
    return { id: form.id };
  }

  async update(user: RequestUser, id: string, dto: FormDto) {
    const form = await this.one(user, id);
    const { companyId, content, data } = await this.checked(user, dto);
    const before = await this.prisma.crmFormVersion.findUniqueOrThrow({ where: { formId_version: { formId: id, version: form.version } } });
    const changed = JSON.stringify(formContentSchema.parse(before.content)) !== JSON.stringify(content);
    await this.prisma.$transaction(async (tx) => {
      // A version is never rewritten: what somebody agreed to stays readable.
      if (changed) await tx.crmFormVersion.create({ data: { companyId, formId: id, version: form.version + 1, content: content as unknown as Prisma.InputJsonValue, createdById: user.id } });
      await tx.crmForm.update({ where: { id }, data: { ...data, ...(changed ? { version: form.version + 1 } : {}) } });
    });
    await this.log(user, id, AuditAction.UPDATE, { name: data.name, active: data.active });
    return { id };
  }

  /** A new secret for one of the two machine doors. Shown this once; only its hash is kept. The one before stops working. */
  async secret(user: RequestUser, id: string, kind: 'hook' | 'google') {
    const form = await this.one(user, id);
    // Google's field takes it as typed: letters and digits only.
    const secret = kind === 'google' ? randomBytes(16).toString('hex') : randomBytes(24).toString('base64url');
    await this.prisma.crmForm.update({ where: { id }, data: kind === 'google' ? { googleHash: hashOf(secret) } : { hookHash: hashOf(secret) } });
    await this.log(user, id, AuditAction.UPDATE, { madeSecretFor: kind });
    return { secret, path: kind === 'google' ? `/api/v1/public/crm/google/${form.publicKey}` : `/api/v1/public/crm/hooks/${form.publicKey}/${secret}` };
  }

  async qr(text: string) {
    if (!/^https?:\/\//.test(text)) throw new BadRequestException('Only a web address can be made into a code');
    return { image: await toDataURL(text, { margin: 2, width: 480 }) };
  }

  /** What was sent in with a lead, for who may see the lead. */
  async ofLead(user: RequestUser, leadId: string) {
    const { row } = await this.leads.visible(user, leadId);
    const sent = await this.prisma.crmSubmission.findMany({ where: { companyId: row.companyId, leadId }, orderBy: { createdAt: 'desc' }, take: 20, include: { files: true } });
    const forms = await this.prisma.crmForm.findMany({ where: { companyId: row.companyId, id: { in: sent.map((one) => one.formId) } }, select: { id: true, name: true } });
    return sent.map((one) => {
      const typed = one.data as unknown as Typed;
      return {
        id: one.id,
        at: typed.askedAt ?? one.createdAt,
        via: one.via,
        form: forms.find((form) => form.id === one.formId)?.name ?? marketplaceOf(typed.marketplace)?.name ?? '',
        name: typed.name,
        phone: typed.phone,
        email: typed.email,
        city: typed.city,
        message: typed.message,
        answers: typed.answers,
        agreed: typed.ticks.map((tick) => tick.text),
        campaign: typed.campaign,
        files: one.files.map((file) => ({ id: file.id, name: file.fileName, size: file.sizeBytes })),
        filesLost: typed.filesLost ?? 0,
      };
    });
  }

  async file(user: RequestUser, leadId: string, fileId: string): Promise<{ name: string; content: Buffer }> {
    const { row } = await this.leads.visible(user, leadId);
    const file = await this.prisma.crmSubmissionFile.findFirst({ where: { companyId: row.companyId, id: fileId, submission: { leadId } } });
    if (!file) throw new NotFoundException('File not found');
    return { name: file.fileName, content: await this.storage.read(file.storageKey) };
  }

  private log(user: RequestUser, entityId: string, action: AuditAction, values: Record<string, string | boolean>) {
    return this.audit.log({ companyId: user.companyId, userId: user.id, action, entityType: 'CrmForm', entityId, newValues: values });
  }
}
