import { BadGatewayException, BadRequestException, HttpException, Injectable, Logger, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { AuditAction, EinvoiceDocumentType, EinvoiceStatus, Prisma } from '@prisma/client';
import type { RequestUser } from '../../../common/types/request-user';
import { clampTake } from '../../../common/utils/pagination';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { SecretVaultService } from '../../secret-vault/secret-vault.service';
import { isValidGstin } from '../../../common/utils/gstin';
import { GspError, type GspSession, type GstinDetails, type GstPortalProvider } from './gst-portal.provider';
import { GspProviderRegistry } from './gsp-providers';

const PIN = /^[1-9]\d{5}$/;
/** A cached session is renewed this long before it expires. */
const SESSION_MARGIN_MS = 60_000;
/** A GSTIN checked within this long is answered from the last check. */
export const GSTIN_LOOKUP_FRESH_MS = 7 * 24 * 60 * 60 * 1000;

/** The vault secret holding a registration's GST portal password. */
export const gspSecretName = (registrationId: string) => `gsp.${registrationId}`;

export type GspOperation =
  | 'AUTHENTICATE'
  | 'GENERATE_IRN'
  | 'CANCEL_IRN'
  | 'GENERATE_EWB'
  | 'CANCEL_EWB'
  | 'UPDATE_EWB_VEHICLE'
  | 'EXTEND_EWB'
  | 'UPDATE_EWB_TRANSPORTER'
  | 'LOOKUP_GSTIN';
export type GspCallContext = { companyId: string; registrationId: string | null; provider: string; operation: GspOperation; documentType?: EinvoiceDocumentType | null; documentId?: string | null };
export type PortalRegistration = { id: string; companyId: string; gstin: string; gspProvider: string | null; gspUsername: string | null };

const registrationSelect = {
  id: true,
  companyId: true,
  gstin: true,
  legalName: true,
  tradeName: true,
  registrationType: true,
  address: true,
  location: true,
  pincode: true,
  isActive: true,
  isDefault: true,
  gspProvider: true,
  gspUsername: true,
  gspVerifiedAt: true,
  einvoiceEnabled: true,
  ewaybillEnabled: true,
} as const;
type RegistrationRow = Prisma.GstRegistrationGetPayload<{ select: typeof registrationSelect }>;

/** What a registration lacks before e-invoicing can be switched on (the audit's finding 3: never on without verified credentials). */
export function einvoiceReadiness(r: Pick<RegistrationRow, 'isActive' | 'registrationType' | 'legalName' | 'address' | 'location' | 'pincode' | 'gspVerifiedAt'>): string[] {
  const missing: string[] = [];
  if (!r.isActive) missing.push('The registration is inactive.');
  if (r.registrationType === 'COMPOSITION') missing.push('A composition taxpayer issues bills of supply, which get no e-invoice.');
  if (!r.legalName?.trim()) missing.push('Add the legal name, as registered for GST.');
  if (!r.address?.trim()) missing.push('Add the address.');
  if (!r.location?.trim()) missing.push('Add the city.');
  if (!PIN.test(r.pincode ?? '')) missing.push('Add the PIN code.');
  if (!r.gspVerifiedAt) missing.push('Save the GST portal credentials and verify them.');
  return missing;
}

/** What a registration lacks before its e-way bills can be generated through the provider (the bill holds the rest). */
export function ewaybillReadiness(r: Pick<RegistrationRow, 'isActive' | 'gspVerifiedAt'>): string[] {
  const missing: string[] = [];
  if (!r.isActive) missing.push('The registration is inactive.');
  if (!r.gspVerifiedAt) missing.push('Save the GST portal credentials and verify them.');
  return missing;
}

/**
 * The GST portal through a provider (accounting roadmap slice 4.5a), per GSTIN: the provider and user name on the
 * registration and the password in the company's secret vault (never returned); credentials verify by signing in, and
 * e-invoicing can only be switched on once they have and the registration has what an e-invoice prints of the seller;
 * e-way bills through the provider (4.5b) need only the verified credentials.
 * Every call to a provider is logged to gsp_requests. Signed-in sessions are cached per registration until they expire.
 */
@Injectable()
export class GstPortalService {
  private readonly logger = new Logger(GstPortalService.name);
  private readonly sessions = new Map<string, GspSession & { provider: string; username: string }>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly vault: SecretVaultService,
    private readonly providers: GspProviderRegistry,
    private readonly audit: AuditService,
  ) {}

  /** The providers on offer and each GSTIN's portal set-up, what it lacks for e-invoicing, and its e-invoices by status. */
  async overview(companyId: string) {
    const [registrations, counts] = await Promise.all([
      this.prisma.gstRegistration.findMany({ where: { companyId }, orderBy: [{ isDefault: 'desc' }, { gstin: 'asc' }], select: registrationSelect }),
      this.prisma.einvoiceDocument.groupBy({ by: ['registrationId', 'status'], where: { companyId }, _count: { _all: true } }),
    ]);
    return { providers: this.providers.available(), registrations: registrations.map((r) => this.describe(r, counts)) };
  }

  async status(companyId: string, registrationId: string) {
    const registration = await this.registration(companyId, registrationId);
    const counts = await this.prisma.einvoiceDocument.groupBy({ by: ['registrationId', 'status'], where: { companyId, registrationId }, _count: { _all: true } });
    return this.describe(registration, counts);
  }

  /** Saves a GSTIN's provider credentials once the provider accepts them: the password goes to the vault. */
  async saveCredentials(user: RequestUser, companyId: string, registrationId: string, dto: { provider: string; username: string; password: string }) {
    const registration = await this.registration(companyId, registrationId);
    const provider = this.providers.get(dto.provider);
    const username = dto.username.trim();
    if (!username) throw new BadRequestException('Enter the GST portal user name');
    if (!dto.password) throw new BadRequestException('Enter the GST portal password');
    let session: GspSession;
    try {
      session = await this.call(
        { companyId, registrationId, provider: provider.name, operation: 'AUTHENTICATE' },
        () => provider.authenticate({ gstin: registration.gstin, username, password: dto.password }),
        (s) => ({ expiresAt: s.expiresAt.toISOString() }),
      );
    } catch (error) {
      throw this.refused(error, 'The GST portal refused these credentials');
    }
    await this.vault.put(user, gspSecretName(registrationId), JSON.stringify({ password: dto.password }));
    const verifiedAt = new Date();
    await this.prisma.gstRegistration.update({ where: { id: registrationId }, data: { gspProvider: provider.name, gspUsername: username, gspVerifiedAt: verifiedAt, updatedById: user.id } });
    this.sessions.set(registrationId, { ...session, provider: provider.name, username });
    await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'GST_REGISTRATION', entityId: registrationId, newValues: { gspProvider: provider.name, gspUsername: username, gspVerifiedAt: verifiedAt.toISOString() } });
    return this.status(companyId, registrationId);
  }

  /** Signs in again with the saved credentials; if the portal refuses them, they are no longer verified. */
  async verify(user: RequestUser, companyId: string, registrationId: string) {
    const registration = await this.registration(companyId, registrationId);
    if (!registration.gspProvider || !registration.gspUsername) throw new BadRequestException('Save the GST portal credentials first');
    try {
      await this.session(registration, { fresh: true });
    } catch (error) {
      await this.prisma.gstRegistration.update({ where: { id: registrationId }, data: { gspVerifiedAt: null, updatedById: user.id } });
      throw this.refused(error, 'The GST portal refused the saved credentials');
    }
    await this.prisma.gstRegistration.update({ where: { id: registrationId }, data: { gspVerifiedAt: new Date(), updatedById: user.id } });
    return this.status(companyId, registrationId);
  }

  /** Forgets a GSTIN's credentials (the vault secret too) and switches its e-invoicing off. */
  async removeCredentials(user: RequestUser, companyId: string, registrationId: string) {
    await this.registration(companyId, registrationId);
    try {
      await this.vault.remove(user, gspSecretName(registrationId));
    } catch (error) {
      if (!(error instanceof NotFoundException)) throw error;
    }
    await this.prisma.gstRegistration.update({
      where: { id: registrationId },
      data: { gspProvider: null, gspUsername: null, gspVerifiedAt: null, einvoiceEnabled: false, ewaybillEnabled: false, updatedById: user.id },
    });
    this.sessions.delete(registrationId);
    await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'GST_REGISTRATION', entityId: registrationId, newValues: { gspProvider: null, einvoiceEnabled: false, ewaybillEnabled: false } });
    return this.status(companyId, registrationId);
  }

  /** Switches e-invoicing on (only when nothing is missing) or off for a GSTIN. */
  async setEinvoicing(user: RequestUser, companyId: string, registrationId: string, enabled: boolean) {
    const registration = await this.registration(companyId, registrationId);
    if (enabled) {
      const missing = einvoiceReadiness(registration);
      if (missing.length) throw new BadRequestException(`E-invoicing cannot be switched on for ${registration.gstin} yet. ${missing.join(' ')}`);
    }
    await this.prisma.gstRegistration.update({ where: { id: registrationId }, data: { einvoiceEnabled: enabled, updatedById: user.id } });
    await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'GST_REGISTRATION', entityId: registrationId, newValues: { einvoiceEnabled: enabled } });
    return this.status(companyId, registrationId);
  }

  /** Switches generating e-way bills through the provider on (only with verified credentials) or off for a GSTIN. */
  async setEwaybills(user: RequestUser, companyId: string, registrationId: string, enabled: boolean) {
    const registration = await this.registration(companyId, registrationId);
    if (enabled) {
      const missing = ewaybillReadiness(registration);
      if (missing.length) throw new BadRequestException(`E-way bills cannot be generated through the portal for ${registration.gstin} yet. ${missing.join(' ')}`);
    }
    await this.prisma.gstRegistration.update({ where: { id: registrationId }, data: { ewaybillEnabled: enabled, updatedById: user.id } });
    await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'GST_REGISTRATION', entityId: registrationId, newValues: { ewaybillEnabled: enabled } });
    return this.status(companyId, registrationId);
  }

  /**
   * A taxpayer's details by GSTIN, from the GST portal through any of the company's GSTINs with verified credentials
   * (the default one first). A GSTIN checked within a week is answered from that check unless a fresh one is asked for.
   */
  async lookupGstin(companyId: string, rawGstin: string, opts: { refresh?: boolean } = {}) {
    const gstin = rawGstin.trim().toUpperCase();
    if (!isValidGstin(gstin)) throw new BadRequestException(`${gstin || 'That'} is not a valid GSTIN`);
    const cached = await this.prisma.gstinLookup.findUnique({ where: { companyId_gstin: { companyId, gstin } } });
    if (cached && !opts.refresh && Date.now() - cached.checkedAt.getTime() < GSTIN_LOOKUP_FRESH_MS) return { ...cached, cached: true };
    const registration = await this.prisma.gstRegistration.findFirst({
      where: { companyId, isActive: true, gspVerifiedAt: { not: null }, gspProvider: { not: null } },
      orderBy: [{ isDefault: 'desc' }, { gstin: 'asc' }],
      select: { id: true, companyId: true, gstin: true, gspProvider: true, gspUsername: true },
    });
    if (!registration) throw new BadRequestException('GSTINs are checked on the GST portal through your credentials: save and verify them on GST setup first');
    let details: GstinDetails;
    try {
      details = await this.callWithSession(registration, { operation: 'LOOKUP_GSTIN' }, (provider, session) => provider.lookupGstin(session, gstin), (d) => ({ gstin: d.gstin, status: d.status }));
    } catch (error) {
      throw this.refused(error, `The GST portal did not return ${gstin}`);
    }
    const data = {
      legalName: details.legalName,
      tradeName: details.tradeName,
      status: details.status,
      registrationType: details.registrationType,
      constitution: details.constitution,
      address: details.address,
      city: details.city,
      stateCode: details.stateCode,
      pincode: details.pincode,
      registeredOn: details.registeredOn,
      cancelledOn: details.cancelledOn,
      provider: registration.gspProvider!,
      checkedAt: new Date(),
    };
    const saved = await this.prisma.gstinLookup.upsert({ where: { companyId_gstin: { companyId, gstin } }, create: { companyId, gstin, ...data }, update: data });
    return { ...saved, cached: false };
  }

  /** The provider call log, newest first. */
  requests(companyId: string, query: { registrationId?: string; take?: number }) {
    return this.prisma.gspRequest.findMany({
      where: { companyId, ...(query.registrationId ? { registrationId: query.registrationId } : {}) },
      orderBy: { createdAt: 'desc' },
      take: clampTake(query.take),
      select: { id: true, registrationId: true, provider: true, operation: true, documentType: true, documentId: true, success: true, errorCode: true, errorMessage: true, durationMs: true, createdAt: true },
    });
  }

  /**
   * A signed-in session with the registration's provider: the cached one while it lasts, else a fresh sign-in with the
   * password from the vault. Refusals are GspErrors (no provider, no credentials, the portal's own).
   */
  async session(registration: PortalRegistration, opts: { fresh?: boolean } = {}): Promise<{ provider: GstPortalProvider; session: GspSession }> {
    let provider: GstPortalProvider;
    try {
      provider = this.providers.get(registration.gspProvider);
    } catch (error) {
      throw new GspError('NO_PROVIDER', (error as Error).message);
    }
    const username = registration.gspUsername;
    if (!username) throw new GspError('NO_CREDENTIALS', `The GST portal credentials for ${registration.gstin} are not saved`);
    const cached = this.sessions.get(registration.id);
    if (!opts.fresh && cached && cached.provider === provider.name && cached.username === username && cached.gstin === registration.gstin && cached.expiresAt.getTime() - SESSION_MARGIN_MS > Date.now()) {
      return { provider, session: cached };
    }
    let password: string;
    try {
      password = (JSON.parse(await this.vault.reveal(gspSecretName(registration.id), `GST portal sign-in for ${registration.gstin}`)) as { password: string }).password;
    } catch (error) {
      if (error instanceof NotFoundException) throw new GspError('NO_CREDENTIALS', `The GST portal password for ${registration.gstin} is not saved; save the credentials again`);
      if (error instanceof ServiceUnavailableException) throw new GspError('VAULT', error.message);
      throw error;
    }
    const session = await this.call(
      { companyId: registration.companyId, registrationId: registration.id, provider: provider.name, operation: 'AUTHENTICATE' },
      () => provider.authenticate({ gstin: registration.gstin, username, password }),
      (s) => ({ expiresAt: s.expiresAt.toISOString() }),
    );
    this.sessions.set(registration.id, { ...session, provider: provider.name, username });
    return { provider, session };
  }

  forgetSession(registrationId: string) {
    this.sessions.delete(registrationId);
  }

  /** A provider call with a signed-in session, logged; a session the portal says has expired is renewed once. */
  async callWithSession<T>(
    registration: PortalRegistration,
    ctx: Pick<GspCallContext, 'operation' | 'documentType' | 'documentId'>,
    op: (provider: GstPortalProvider, session: GspSession) => Promise<T>,
    summary?: (result: T) => Prisma.InputJsonValue,
  ): Promise<T> {
    for (let attempt = 0; ; attempt += 1) {
      const { provider, session } = await this.session(registration, { fresh: attempt > 0 });
      try {
        return await this.call({ ...ctx, companyId: registration.companyId, registrationId: registration.id, provider: provider.name }, () => op(provider, session), summary);
      } catch (error) {
        if (attempt > 0 || !(error instanceof GspError) || error.code !== 'AUTH-1036') throw error;
        this.forgetSession(registration.id);
      }
    }
  }

  /** Runs one call to a provider and logs it: what was asked, whether it worked, the portal's error, and how long it took. */
  async call<T>(ctx: GspCallContext, fn: () => Promise<T>, summary?: (result: T) => Prisma.InputJsonValue): Promise<T> {
    const started = Date.now();
    try {
      const result = await fn();
      await this.log(ctx, started, { success: true, response: summary?.(result) });
      return result;
    } catch (error) {
      await this.log(ctx, started, { success: false, errorCode: error instanceof GspError ? error.code : 'ERROR', errorMessage: (error instanceof Error ? error.message : String(error)).slice(0, 1000) });
      throw error;
    }
  }

  /** A provider's refusal as an API error. */
  refused(error: unknown, prefix: string): HttpException {
    if (error instanceof GspError) return new BadRequestException(`${prefix}: ${error.message} (${error.code})`, { cause: error });
    if (error instanceof HttpException) return error;
    return new BadGatewayException(`${prefix}: the GST portal provider could not be reached (${error instanceof Error ? error.message : String(error)})`);
  }

  private async log(ctx: GspCallContext, started: number, outcome: { success: boolean; errorCode?: string; errorMessage?: string; response?: Prisma.InputJsonValue }) {
    try {
      await this.prisma.gspRequest.create({
        data: {
          companyId: ctx.companyId,
          registrationId: ctx.registrationId,
          provider: ctx.provider,
          operation: ctx.operation,
          documentType: ctx.documentType ?? null,
          documentId: ctx.documentId ?? null,
          success: outcome.success,
          errorCode: outcome.errorCode ?? null,
          errorMessage: outcome.errorMessage ?? null,
          ...(outcome.response === undefined ? {} : { response: outcome.response }),
          durationMs: Date.now() - started,
        },
      });
    } catch (error) {
      this.logger.warn(`GST portal call not logged: ${(error as Error).message}`);
    }
  }

  private async registration(companyId: string, registrationId: string): Promise<RegistrationRow> {
    const registration = await this.prisma.gstRegistration.findFirst({ where: { id: registrationId, companyId }, select: registrationSelect });
    if (!registration) throw new NotFoundException('GST registration not found');
    return registration;
  }

  private describe(r: RegistrationRow, counts: { registrationId: string; status: EinvoiceStatus; _count: { _all: number } }[]) {
    const count = (status: EinvoiceStatus) => counts.find((c) => c.registrationId === r.id && c.status === status)?._count._all ?? 0;
    const { companyId: _companyId, ...rest } = r;
    return {
      ...rest,
      providerTestOnly: this.providers.isTestOnly(r.gspProvider),
      missing: einvoiceReadiness(r),
      ewaybillMissing: ewaybillReadiness(r),
      einvoices: { pending: count(EinvoiceStatus.PENDING), generated: count(EinvoiceStatus.GENERATED), failed: count(EinvoiceStatus.FAILED), cancelled: count(EinvoiceStatus.CANCELLED) },
    };
  }
}
