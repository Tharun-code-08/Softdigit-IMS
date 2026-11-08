import { BadRequestException, ConflictException, HttpException, HttpStatus, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { AuditAction, Prisma } from '@prisma/client';
import type { Redis } from 'ioredis';
import { performance } from 'perf_hooks';
import { REDIS_CLIENT } from '../../common/cache/redis.provider';
import { requireTenantCompanyId } from '../../common/config/config-resolver.service';
import { assertIntegrationLimit, connectionLimit } from '../../common/integrations/integration-limits';
import { assertAllowedUrl, EgressBlockedError, egressPolicyFromEnv, safeRequest, type SafePostDeps } from '../../common/net/safe-egress';
import type { RequestUser } from '../../common/types/request-user';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { plaintextCredentialFindings, resolveSecretRefs, SECRET_NAME, SecretVaultService } from '../secret-vault/secret-vault.service';
import { ConnectorExecutionsService } from './connector-executions.service';

/** Connection tests a company may run per minute (env CONNECTION_TEST_LIMIT_PER_MINUTE, default 5). */
export function connectionTestLimit(env: NodeJS.ProcessEnv = process.env): number {
  const n = Number(env.CONNECTION_TEST_LIMIT_PER_MINUTE ?? 5);
  return Number.isInteger(n) && n > 0 ? n : 5;
}

export type ConnectionInput = { baseUrl?: string; testPath?: string | null; headers?: Record<string, string> };
export type TestResult = { ok: boolean; status: number | null; latencyMs: number; detail: string; testedAt: Date };

/** Remove anything a diagnostic must not show: the secret values used, and any query string. */
export function redact(message: string, secrets: readonly string[]): string {
  let out = message;
  for (const secret of secrets) if (secret.length >= 4) out = out.split(secret).join('[REDACTED]');
  return out.replace(/(https?:\/\/[^\s?#]+)\?[^\s#]*/g, '$1?[REDACTED]').slice(0, 500);
}

/**
 * A tenant's connections to external systems (E17, #195). A connection holds
 * a base URL and headers, never a credential: header values may only refer to
 * vault secrets. Testing one is rate limited per company, goes through the
 * egress guard, reveals secrets only after the destination is allowed, and
 * returns redacted diagnostics.
 */
@Injectable()
export class ConnectionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly vault: SecretVaultService,
    @Inject(REDIS_CLIENT) private readonly redis: Pick<Redis, 'incr' | 'expire'>,
    private readonly executions: ConnectorExecutionsService,
  ) {}

  /** Exposed for tests: the HTTP client and DNS the test request uses. */
  deps: SafePostDeps = {};

  private validate(input: ConnectionInput, partial: boolean) {
    if (!partial || input.baseUrl !== undefined) {
      let url: URL;
      try {
        url = new URL(String(input.baseUrl));
      } catch {
        throw new BadRequestException('baseUrl must be a valid URL');
      }
      if (url.protocol !== 'https:') throw new BadRequestException('baseUrl must use https');
    }
    if (input.testPath != null && (typeof input.testPath !== 'string' || !input.testPath.startsWith('/') || input.testPath.length > 500)) {
      throw new BadRequestException('testPath must be a path starting with "/"');
    }
    if (input.headers !== undefined) {
      if (typeof input.headers !== 'object' || Array.isArray(input.headers) || Object.values(input.headers).some((v) => typeof v !== 'string')) {
        throw new BadRequestException('headers must map names to strings');
      }
    }
    const found = plaintextCredentialFindings({ url: input.baseUrl, headers: input.headers });
    if (found.length) {
      throw new BadRequestException({
        code: 'PLAINTEXT_CREDENTIAL',
        message: `Store credentials in the secret vault and refer to them as {{secret:NAME}}: ${found.join(', ')}`,
      });
    }
  }

  private view<T extends { headers: Prisma.JsonValue }>(row: T) {
    return { ...row, headers: (row.headers ?? {}) as Record<string, string> };
  }

  /** The connections, each with its last test result and the last time a workflow used it. */
  async list() {
    const companyId = requireTenantCompanyId();
    const rows = await this.prisma.integrationConnection.findMany({ where: { companyId }, orderBy: { name: 'asc' } });
    const lastRuns = await this.executions.lastRuns(rows.map((r) => r.name));
    return rows.map((r) => ({ ...this.view(r), lastRun: lastRuns.get(r.name) ?? null }));
  }

  /** A connection's target for an outbound call by this company (headers still hold {{secret:...}} references). */
  async lookup(name: string): Promise<{ baseUrl: string; headers: Record<string, string> } | null> {
    const companyId = requireTenantCompanyId();
    const row = await this.prisma.integrationConnection.findUnique({ where: { companyId_name: { companyId, name } }, select: { baseUrl: true, headers: true } });
    return row ? { baseUrl: row.baseUrl, headers: (row.headers ?? {}) as Record<string, string> } : null;
  }

  private async find(name: string) {
    const companyId = requireTenantCompanyId();
    const row = await this.prisma.integrationConnection.findUnique({ where: { companyId_name: { companyId, name } } });
    if (!row) throw new NotFoundException(`No connection named ${name}`);
    return row;
  }

  async create(user: RequestUser, name: string, input: ConnectionInput) {
    const companyId = requireTenantCompanyId();
    if (!SECRET_NAME.test(name)) throw new BadRequestException('Connection names start with a letter and use letters, digits, ".", "_" or "-" (at most 64)');
    this.validate(input, false);
    try {
      const row = await this.prisma.$transaction(async (tx) => {
        await assertIntegrationLimit(tx, 'connections', companyId, connectionLimit(), () => tx.integrationConnection.count({ where: { companyId } }));
        return tx.integrationConnection.create({
          data: { companyId, name, baseUrl: input.baseUrl!, testPath: input.testPath ?? null, headers: input.headers ?? {}, createdById: user.id, updatedById: user.id },
        });
      });
      await this.audit.logTenant(user, { action: AuditAction.CONNECTION_CREATED, entityType: 'IntegrationConnection', entityId: row.id, newValues: { name, baseUrl: row.baseUrl } });
      return this.view(row);
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') throw new ConflictException(`A connection named ${name} already exists`);
      throw err;
    }
  }

  async update(user: RequestUser, name: string, input: ConnectionInput) {
    const before = await this.find(name);
    this.validate({ baseUrl: input.baseUrl ?? before.baseUrl, testPath: input.testPath, headers: input.headers }, false);
    const row = await this.prisma.integrationConnection.update({
      where: { id: before.id },
      data: {
        ...(input.baseUrl !== undefined ? { baseUrl: input.baseUrl } : {}),
        ...(input.testPath !== undefined ? { testPath: input.testPath } : {}),
        ...(input.headers !== undefined ? { headers: input.headers } : {}),
        updatedById: user.id,
      },
    });
    await this.audit.logTenant(user, {
      action: AuditAction.CONNECTION_UPDATED,
      entityType: 'IntegrationConnection',
      entityId: row.id,
      oldValues: { baseUrl: before.baseUrl, testPath: before.testPath, headerNames: Object.keys((before.headers ?? {}) as object) },
      newValues: { baseUrl: row.baseUrl, testPath: row.testPath, headerNames: Object.keys((row.headers ?? {}) as object) },
    });
    return this.view(row);
  }

  async remove(user: RequestUser, name: string) {
    const row = await this.find(name);
    await this.prisma.integrationConnection.delete({ where: { id: row.id } });
    await this.audit.logTenant(user, { action: AuditAction.CONNECTION_DELETED, entityType: 'IntegrationConnection', entityId: row.id, newValues: { name } });
  }

  /** Reach the connection once (GET base URL + test path) and record what happened. */
  async test(user: RequestUser, name: string): Promise<TestResult> {
    const row = await this.find(name);
    if (!(await this.withinTestLimit(row.companyId))) {
      throw new HttpException(`At most ${connectionTestLimit()} connection tests per minute`, HttpStatus.TOO_MANY_REQUESTS);
    }
    // Base path is kept: https://api.example.com/v2 + /ping is https://api.example.com/v2/ping.
    const url = row.testPath ? `${row.baseUrl.replace(/\/+$/, '')}${row.testPath}` : row.baseUrl;
    const policy = egressPolicyFromEnv();
    const used: string[] = [];
    const started = performance.now();
    let result: Omit<TestResult, 'latencyMs' | 'testedAt'>;
    try {
      // Same order as a webhook: the destination must be allowed before any secret is decrypted.
      assertAllowedUrl(url, policy);
      const headers: Record<string, string> = {};
      for (const [header, value] of Object.entries((row.headers ?? {}) as Record<string, string>)) {
        headers[header] = await resolveSecretRefs(value, async (secret) => {
          const v = await this.vault.reveal(secret, `connection test ${name}`);
          used.push(v);
          return v;
        });
      }
      const { status } = await safeRequest('GET', url, undefined, headers, policy, this.deps);
      result = { ok: status >= 200 && status < 300, status, detail: `HTTP ${status}` };
    } catch (err) {
      const blocked = err instanceof EgressBlockedError;
      const message = err instanceof HttpException ? String((err.getResponse() as { message?: string }).message ?? err.message) : (err as Error).message;
      result = { ok: false, status: null, detail: `${blocked ? 'blocked: ' : ''}${message}` };
    }
    const tested: TestResult = { ...result, detail: redact(result.detail, used), latencyMs: Math.round(performance.now() - started), testedAt: new Date() };
    await this.prisma.integrationConnection.update({
      where: { id: row.id },
      data: { lastTestedAt: tested.testedAt, lastTestOk: tested.ok, lastTestDetail: tested.detail },
    });
    await this.audit.logTenant(user, {
      action: AuditAction.CONNECTION_TESTED,
      entityType: 'IntegrationConnection',
      entityId: row.id,
      newValues: { name, ok: tested.ok, status: tested.status, detail: tested.detail },
    });
    return tested;
  }

  private async withinTestLimit(companyId: string): Promise<boolean> {
    const key = `connection-test:rl:${companyId}:${Math.floor(Date.now() / 60_000)}`;
    try {
      const n = await this.redis.incr(key);
      if (n === 1) await this.redis.expire(key, 120);
      return n <= connectionTestLimit();
    } catch {
      return true;
    }
  }
}
