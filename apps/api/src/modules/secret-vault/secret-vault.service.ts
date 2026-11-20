import { BadRequestException, Injectable, Logger, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { AuditAction } from '@prisma/client';
import type { RequestUser } from '../../common/types/request-user';
import { assertMayRedirectSyncs } from '../../common/integrations/sync-permissions';
import { requireTenantCompanyId } from '../../common/config/config-resolver.service';
import { assertIntegrationLimit, secretLimit } from '../../common/integrations/integration-limits';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { keyringFromEnv, openSecret, sealSecret, VaultUnavailableError, type Keyring } from './vault-crypto';
import { rewrapStaleSecrets } from './vault-rotation';

export const SECRET_NAME = /^[A-Za-z][A-Za-z0-9_.-]{0,63}$/;
const MAX_SECRET_BYTES = 8 * 1024;

/** `{{secret:NAME}}`: how configuration refers to a vault secret instead of holding it. */
export const SECRET_REF = /^\{\{secret:([A-Za-z][A-Za-z0-9_.-]{0,63})\}\}$/;
/** Every `{{secret:NAME}}` inside a value, e.g. `Bearer {{secret:ERP_TOKEN}}`. */
export const SECRET_REFS = /\{\{secret:([A-Za-z][A-Za-z0-9_.-]{0,63})\}\}/g;

const CREDENTIAL_NAME = /(^|[-_.])(authorization|auth|api[-_]?key|apikey|key|token|secret|password|passwd|pwd|cookie|session|signature|sig|credential|bearer)([-_.]|$)/i;

/**
 * Where a webhook's configuration holds a credential in plain text: a header
 * or URL query parameter that looks like one and has no {{secret:...}}
 * reference (#195: plaintext credentials never appear in workflow definitions).
 */
export function plaintextCredentialFindings(params: Readonly<Record<string, unknown>> | undefined): string[] {
  const findings: string[] = [];
  const headers = params?.headers;
  if (headers && typeof headers === 'object') {
    for (const [name, value] of Object.entries(headers as Record<string, unknown>)) {
      const hasRef = typeof value === 'string' && new RegExp(SECRET_REFS.source).test(value);
      if (CREDENTIAL_NAME.test(name) && typeof value === 'string' && value.trim() && !hasRef) findings.push(`header ${name}`);
    }
  }
  if (typeof params?.url === 'string') {
    try {
      const url = new URL(params.url);
      if (url.username || url.password) findings.push('credentials in the URL');
      for (const [name, value] of url.searchParams) {
        if (CREDENTIAL_NAME.test(name) && !new RegExp(SECRET_REFS.source).test(value)) findings.push(`query parameter ${name}`);
      }
    } catch {
      // An invalid URL is reported by the egress guard when it runs.
    }
  }
  return findings;
}

/** Replace each secret reference in `value` with the secret, through `reveal`. */
export async function resolveSecretRefs(value: string, reveal: (name: string) => Promise<string>): Promise<string> {
  const names = [...new Set([...value.matchAll(SECRET_REFS)].map((m) => m[1]))];
  let out = value;
  for (const name of names) {
    const secret = await reveal(name);
    out = out.split(`{{secret:${name}}}`).join(secret);
  }
  return out;
}

export type SecretMetadata = { name: string; version: number; lastUsedAt: Date | null; createdAt: Date; updatedAt: Date };

/**
 * Tenant secret vault (#195). Values go in through put() and come out only
 * through reveal(), which is for the server's own use (a connector sending a
 * request) and is audited. No API returns a value; list() returns metadata.
 * Every call runs in the caller's tenant context, so RLS keeps one company
 * from reading or overwriting another's secrets.
 */
@Injectable()
export class SecretVaultService {
  private readonly logger = new Logger(SecretVaultService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  private keyring(): Keyring {
    try {
      return keyringFromEnv();
    } catch (err) {
      throw new ServiceUnavailableException((err as Error).message);
    }
  }

  async list(): Promise<SecretMetadata[]> {
    const companyId = requireTenantCompanyId();
    return this.prisma.tenantSecret.findMany({
      where: { companyId },
      select: { name: true, version: true, lastUsedAt: true, createdAt: true, updatedAt: true },
      orderBy: { name: 'asc' },
    });
  }

  /** Create a secret or rotate its value (a new data key and version each time). */
  async put(user: RequestUser, name: string, value: string): Promise<SecretMetadata> {
    const companyId = requireTenantCompanyId();
    if (!SECRET_NAME.test(name)) throw new BadRequestException('Secret names start with a letter and use letters, digits, ".", "_" or "-" (at most 64)');
    if (typeof value !== 'string' || !value.length || Buffer.byteLength(value) > MAX_SECRET_BYTES) {
      throw new BadRequestException(`A secret value is 1 to ${MAX_SECRET_BYTES} bytes`);
    }
    await this.assertMayRedirect(user, companyId, name);
    const sealed = sealSecret(this.keyring(), companyId, name, value);
    const existing = await this.prisma.tenantSecret.findUnique({ where: { companyId_name: { companyId, name } }, select: { id: true } });
    // Rotating a secret is always allowed; a new one counts against the company's limit.
    const row = existing
      ? await this.prisma.tenantSecret.update({ where: { id: existing.id }, data: { ...sealed, version: { increment: 1 }, updatedById: user.id } })
      : await this.prisma.$transaction(async (tx) => {
          await assertIntegrationLimit(tx, 'secrets', companyId, secretLimit(), () => tx.tenantSecret.count({ where: { companyId } }));
          return tx.tenantSecret.create({ data: { companyId, name, ...sealed, createdById: user.id, updatedById: user.id } });
        });
    await this.audit.logTenant(user, {
      action: existing ? AuditAction.SECRET_ROTATED : AuditAction.SECRET_CREATED,
      entityType: 'TenantSecret',
      entityId: row.id,
      newValues: { name, version: row.version },
    });
    return { name: row.name, version: row.version, lastUsedAt: row.lastUsedAt, createdAt: row.createdAt, updatedAt: row.updatedAt };
  }

  /**
   * A new value for a secret a connection refers to reaches whatever that value opens: for a sync on that
   * connection that writes into the books (a Razorpay key, say), that decides what it does.
   */
  private async assertMayRedirect(user: RequestUser, companyId: string, name: string): Promise<void> {
    const ref = `{{secret:${name}}}`;
    const connections = (await this.prisma.integrationConnection.findMany({ where: { companyId }, select: { id: true, kind: true, headers: true, auth: true } })).filter((c) =>
      JSON.stringify([c.headers, c.auth]).includes(ref),
    );
    if (!connections.length) return;
    const syncs = await this.prisma.integrationSync.findMany({ where: { companyId, connectionId: { in: connections.map((c) => c.id) } }, select: { name: true, entity: true, connectionId: true } });
    for (const c of connections) assertMayRedirectSyncs(user, c.kind, syncs.filter((s) => s.connectionId === c.id));
  }

  async remove(user: RequestUser, name: string): Promise<void> {
    const companyId = requireTenantCompanyId();
    const row = await this.prisma.tenantSecret.findUnique({ where: { companyId_name: { companyId, name } }, select: { id: true } });
    if (!row) throw new NotFoundException(`No secret named ${name}`);
    await this.prisma.tenantSecret.delete({ where: { id: row.id } });
    await this.audit.logTenant(user, { action: AuditAction.SECRET_DELETED, entityType: 'TenantSecret', entityId: row.id, newValues: { name } });
  }

  /**
   * The plaintext value, for the server's own use only (never return it to a
   * client). Audited with the purpose, e.g. "webhook for invoice-dunning v3".
   */
  async reveal(name: string, purpose: string): Promise<string> {
    const companyId = requireTenantCompanyId();
    const row = await this.prisma.tenantSecret.findUnique({ where: { companyId_name: { companyId, name } } });
    if (!row) throw new NotFoundException(`No secret named ${name}`);
    let value: string;
    try {
      value = openSecret(keyringFromEnv(), companyId, name, row);
    } catch (err) {
      if (err instanceof VaultUnavailableError) throw new ServiceUnavailableException(err.message);
      throw err;
    }
    await this.prisma.tenantSecret.update({ where: { id: row.id }, data: { lastUsedAt: new Date() } });
    await this.audit.log({
      companyId,
      action: AuditAction.SECRET_ACCESSED,
      entityType: 'TenantSecret',
      entityId: row.id,
      newValues: { name, version: row.version, purpose: purpose.slice(0, 200) },
    });
    return value;
  }

  /**
   * After adding a new master key and making it active: re-seal every secret of
   * this company under it, so the old key can be removed. Returns how many moved.
   * For every company at once, operators run `npm run vault:rewrap -w apps/api`.
   */
  async rewrapAll(): Promise<number> {
    const companyId = requireTenantCompanyId();
    const keyring = this.keyring();
    const result = await rewrapStaleSecrets(this.prisma, keyring, companyId);
    if (result.rewrapped) this.logger.log(`Re-wrapped ${result.rewrapped} secret(s) for company ${companyId} under ${keyring.activeId}`);
    for (const f of result.failed) this.logger.error(`Secret ${f.name} of company ${companyId} could not be re-wrapped: ${f.reason}`);
    return result.rewrapped;
  }
}
