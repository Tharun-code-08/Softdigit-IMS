import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { BadRequestException, HttpException, Injectable, NotFoundException, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { CrmForm, CrmSubmissionVia } from '@prisma/client';
import { isCompanySuspended } from '../../../common/auth/company-suspension';
import { ModuleAccessService } from '../../../common/config/module-access.service';
import { classifyFile, safeFileName } from '../../../common/record-comments/file-rules';
import { ClamavScannerService } from '../../../common/scanning/clamav-scanner.service';
import { verifyTurnstile } from '../../../common/security/turnstile';
import { AttachmentStorage } from '../../../common/storage/attachment-storage';
import { TenantContext } from '../../../common/tenant/tenant-context';
import { PrismaService } from '../../../prisma/prisma.service';
import type { CrmFeatureKey } from '../setup/crm-features';
import { CrmSetupService } from '../setup/crm-setup.service';
import { formContentSchema, isAsked, typedEmail, typedPhone, typedText, type FormContent, type Typed } from './form-content';
import type { FormView, PageValues } from './form-page';
import { IntakeService, type TakenFile } from './intake.service';

export type Upload = { originalname: string; buffer: Buffer };
export type Sent = { thanks: FormContent } | { view: FormView };

const MOST_FILE_BYTES = 5 * 1024 * 1024;
export const MOST_FILES = 3;
export const FILE_LIMITS = { files: MOST_FILES, fileSize: MOST_FILE_BYTES, fields: 40, fieldSize: 8_000 };
/** What is taken, and the ending its name gets: by the content, not by what the stranger called it. */
const FILE_TYPES: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'application/pdf': 'pdf' };
/** How many one form takes in an hour, by door. More than this is not a busy shop. */
const MOST_AN_HOUR: Record<Exclude<CrmSubmissionVia, 'META' | 'MARKETPLACE'>, number> = { FORM: 200, HOOK: 500, GOOGLE: 1000 };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const hashOf = (secret: string) => createHash('sha256').update(secret).digest('hex');
export const matches = (secret: unknown, hash: string | null) => typeof secret === 'string' && hash !== null && timingSafeEqual(Buffer.from(hashOf(secret)), Buffer.from(hash));
const notOpen = () => new NotFoundException('This form is not open.');
const busy = () => new HttpException('Too many messages in a short time. Please try again in an hour.', 429);
/** The same message without an id of its own is kept once a day. */
const sameAs = (typed: Typed) => hashOf(JSON.stringify([typed.name, typed.phone, typed.email, typed.message, typed.answers, new Date().toISOString().slice(0, 10)]));

/**
 * The doors strangers use: a hosted page, an address for other systems, and Google's ad forms. Each checks that the
 * form is open and switched on for the company, and hands what came to the intake.
 */
@Injectable()
export class PublicFormsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly modules: ModuleAccessService,
    private readonly setups: CrmSetupService,
    private readonly intake: IntakeService,
    private readonly scanner: ClamavScannerService,
    private readonly storage: AttachmentStorage,
    private readonly config: ConfigService,
  ) {}

  private in<T>(companyId: string, work: () => Promise<T>): Promise<T> {
    return TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, async () => await work());
  }

  /** The check that a person is there. A form is never open without it. */
  siteKey(): string | null {
    const [site, secret] = ['TURNSTILE_SITE_KEY', 'TURNSTILE_SECRET_KEY'].map((name) => this.config.get<string>(name)?.trim());
    return site && secret ? site : null;
  }

  /** Files of strangers are taken only when they can be scanned and stored. */
  filesPossible(): boolean {
    return this.scanner.isConfigured() && this.storage.configured();
  }

  private async open(publicKey: string, feature: CrmFeatureKey): Promise<CrmForm> {
    const form = publicKey.length > 64 ? null : await TenantContext.runWithSystemAccess(async () => await this.prisma.crmForm.findUnique({ where: { publicKey } }));
    if (!form?.active || !(await this.takes(form.companyId, form.shopId, feature))) throw notOpen();
    return form;
  }

  /** Whether a company takes what comes in through this door for this shop. */
  async takes(companyId: string, shopId: string, feature: CrmFeatureKey): Promise<boolean> {
    if ((await isCompanySuspended(this.prisma, companyId)) || !(await this.modules.isEnabled(companyId, null, 'crm'))) return false;
    if (!(await this.in(companyId, () => this.prisma.shop.count({ where: { id: shopId, companyId, isActive: true } })))) return false;
    const { document } = await this.in(companyId, () => this.setups.live(companyId));
    return document.features[feature];
  }

  /** Only the texts of now: an older set is never picked by the sender. */
  private async contentOf(form: CrmForm): Promise<FormContent> {
    const row = await this.in(form.companyId, () => this.prisma.crmFormVersion.findUniqueOrThrow({ where: { formId_version: { formId: form.id, version: form.version } } }));
    return formContentSchema.parse(row.content);
  }

  private view(content: FormContent, version: number, campaign: string | null, more: { values?: PageValues; error?: string; nonce?: string } = {}): FormView {
    const siteKey = this.siteKey();
    if (!siteKey) throw new ServiceUnavailableException('This form cannot take messages at the moment.');
    return { content, version, siteKey, campaign, files: content.askFiles && this.filesPossible(), ...more, nonce: more.nonce ?? randomUUID() };
  }

  async page(publicKey: string, query: Record<string, unknown>): Promise<FormView> {
    const form = await this.open(publicKey, 'forms');
    return this.view(await this.contentOf(form), form.version, typedText(query.c, 100) ?? typedText(query.utm_campaign, 100));
  }

  async submit(publicKey: string, body: Record<string, unknown>, uploads: Upload[]): Promise<Sent> {
    const form = await this.open(publicKey, 'forms');
    const content = await this.contentOf(form);
    const version = form.version;
    const campaign = typedText(body.c, 100);
    const nonce = typeof body.nonce === 'string' && UUID.test(body.nonce) ? body.nonce : randomUUID();
    const values: PageValues = Object.fromEntries(Object.entries(body).map(([name, value]) => [name, typeof value === 'string' ? value : undefined]));
    const again = (error: string): Sent => ({ view: this.view(content, version, campaign, { values, error, nonce }) });
    if (!this.siteKey()) throw new ServiceUnavailableException('This form cannot take messages at the moment.');
    // A field people do not see: a program that fills every field gets the same thanks, and nothing is kept.
    if (typedText(body.website, 100)) return { thanks: content };
    if (Number(body.v) !== version) {
      // Questions and ticks may have moved: what was typed in them is not carried over to other words.
      const kept = Object.fromEntries(Object.entries(values).filter(([field]) => !/^(q|tick)\d+$/.test(field)));
      return { view: this.view(content, version, campaign, { values: kept, error: 'This form was changed just now. Please check it and send again.', nonce }) };
    }
    try {
      await verifyTurnstile(this.config, typeof body['cf-turnstile-response'] === 'string' ? body['cf-turnstile-response'] : undefined);
    } catch (error) {
      if (error instanceof BadRequestException) return again('Please complete the check that you are a person, then send again.');
      throw error;
    }
    if ((await this.intake.lastHour(form, 'FORM')) >= MOST_AN_HOUR.FORM) throw busy();

    const name = typedText(body.name, 120);
    const phone = typedPhone(body.phone);
    const email = content.askEmail ? typedEmail(body.email) : null;
    if (!name) return again('Please write your name.');
    if (typedText(body.phone, 30) && !phone) return again('Please check the phone number.');
    if (content.askEmail && typedText(body.email, 254) && !email) return again('Please check the email address.');
    if (!phone && !email) return again(content.askEmail ? 'Please give a phone number or an email address.' : 'Please give a phone number.');
    const answers: Typed['answers'] = [];
    for (const [i, question] of content.questions.entries()) {
      // What was not asked is neither needed nor kept.
      if (!isAsked(question, body)) continue;
      const answer = typedText(body[`q${i}`], 300);
      if (question.required && !answer) return again(`Please answer: ${question.label}`);
      if (answer && question.choices.length > 0 && !question.choices.includes(answer)) return again(`Please choose: ${question.label}`);
      if (answer) answers.push({ question: question.label, answer });
    }
    let files: TakenFile[] = [];
    if (content.askFiles && this.filesPossible()) {
      try {
        files = await this.checked(uploads);
      } catch (error) {
        if (error instanceof BadRequestException) return again('Only photos and PDF files up to 5 MB can be sent.');
        throw error;
      }
    }
    await this.intake.keep({
      form,
      via: 'FORM',
      externalId: nonce,
      files,
      typed: {
        name,
        phone,
        email,
        city: content.askCity ? typedText(body.city, 80) : null,
        message: content.askMessage ? typedText(body.message, 1000) : null,
        answers,
        campaign: campaign ?? form.campaign,
        ticks: content.ticks.filter((_, i) => body[`tick${i}`] === 'yes'),
        textVersion: version,
      },
    });
    return { thanks: content };
  }

  /** A stranger's files: a few, small, photos or PDF by their content, and scanned or not taken. */
  private async checked(uploads: Upload[]): Promise<TakenFile[]> {
    if (!Array.isArray(uploads) || uploads.length > MOST_FILES || uploads.some((one) => one.buffer.length > MOST_FILE_BYTES)) throw new BadRequestException('Too much');
    const files: TakenFile[] = [];
    // An empty file field sends a part without a file.
    for (const upload of uploads.filter((one) => one.buffer.length > 0)) {
      const name = safeFileName(Buffer.from(upload.originalname, 'latin1').toString('utf8'));
      const { contentType } = classifyFile(upload.buffer, name);
      const ending = FILE_TYPES[contentType];
      if (!ending) throw new BadRequestException('Not a photo or a PDF');
      await this.scanner.scanOrRefuse(upload.buffer, 'CRM form file');
      files.push({ name: `${name.replace(/\.[^.]*$/, '').slice(0, 150) || 'file'}.${ending}`, contentType, content: upload.buffer });
    }
    return files;
  }

  /** Another system sends a lead to the form's secret address. */
  async hook(publicKey: string, secret: string, body: Record<string, unknown>): Promise<void> {
    const form = await this.open(publicKey, 'hooks');
    if (!matches(secret, form.hookHash)) throw notOpen();
    if ((await this.intake.lastHour(form, 'HOOK')) >= MOST_AN_HOUR.HOOK) throw new ServiceUnavailableException('Too many messages in a short time. Send this one again later.');
    const phone = typedPhone(body.phone);
    const email = typedEmail(body.email);
    if (!phone && !email) throw new BadRequestException('Send a phone number or an email address');
    const typed: Typed = {
      name: typedText(body.name, 120) ?? phone ?? email!,
      phone,
      email,
      city: typedText(body.city, 80),
      message: typedText(body.message, 1000),
      answers: [],
      campaign: typedText(body.campaign, 100) ?? form.campaign,
      ticks: [],
      textVersion: null,
    };
    await this.intake.keep({ form, via: 'HOOK', externalId: typedText(body.id, 200) ?? sameAs(typed), typed });
  }

  /**
   * Google's lead form webhook. Google does not send a refused one again, so anything it adds later is ignored, not
   * refused. https://developers.google.com/google-ads/webhook/docs/implementation
   */
  async google(publicKey: string, body: Record<string, unknown>): Promise<void> {
    const form = await this.open(publicKey, 'googleLeads');
    if (!matches(body.google_key, form.googleHash)) throw new UnauthorizedException('The key is not the one of this form');
    if ((await this.intake.lastHour(form, 'GOOGLE')) >= MOST_AN_HOUR.GOOGLE) throw new ServiceUnavailableException('Too many leads in a short time. Send this one again later.');
    const columns = (Array.isArray(body.user_column_data) ? body.user_column_data : []) as Array<{ column_id?: unknown; column_name?: unknown; string_value?: unknown } | null>;
    const of = (...ids: string[]) => ids.map((id) => typedText(columns.find((one) => one?.column_id === id)?.string_value, 254)).find(Boolean) ?? null;
    const known = new Set(['FULL_NAME', 'FIRST_NAME', 'LAST_NAME', 'PHONE_NUMBER', 'WORK_PHONE', 'EMAIL', 'WORK_EMAIL', 'CITY']);
    const phone = typedPhone(of('PHONE_NUMBER')) ?? typedPhone(of('WORK_PHONE'));
    const email = typedEmail(of('EMAIL')) ?? typedEmail(of('WORK_EMAIL'));
    const typed: Typed = {
      name: typedText(of('FULL_NAME') ?? ([of('FIRST_NAME'), of('LAST_NAME')].filter(Boolean).join(' ') || null) ?? phone ?? email, 120) ?? 'Google Ads lead',
      phone,
      email,
      city: typedText(of('CITY'), 80),
      // A number we cannot read is still kept for staff to read.
      message: !phone && of('PHONE_NUMBER', 'WORK_PHONE') ? `Phone as typed: ${of('PHONE_NUMBER', 'WORK_PHONE')}` : null,
      answers: columns
        .flatMap((one) => {
          const id = typedText(one?.column_id, 100);
          const answer = typedText(one?.string_value, 300);
          return id && answer && !known.has(id) ? [{ question: typedText(one?.column_name, 120) ?? id, answer }] : [];
        })
        .slice(0, 10),
      campaign: form.campaign ?? (body.campaign_id ? `Google campaign ${String(body.campaign_id).slice(0, 30)}` : null),
      ticks: [],
      textVersion: null,
    };
    await this.intake.keep({ form, via: 'GOOGLE', externalId: typedText(String(body.lead_id ?? ''), 500) ?? sameAs(typed), typed, isTest: body.is_test === true });
  }
}
