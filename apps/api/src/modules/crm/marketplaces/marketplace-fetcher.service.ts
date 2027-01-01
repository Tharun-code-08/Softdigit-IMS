import { Injectable, Logger } from '@nestjs/common';
import type { CrmMarketplace } from '@prisma/client';
import { decryptSecretWithKeys, encryptSecret, getSmtpCredentialsKey, getSmtpCredentialsKeys } from '../../../common/crypto/secret-cipher';
import { TenantContext } from '../../../common/tenant/tenant-context';
import { PrismaService } from '../../../prisma/prisma.service';
import { PublicFormsService } from '../forms/public-forms.service';
import { inWords, MarketplaceRefusal, type Enquiry, type Keys, type Refusal } from './connector';
import { MarketplaceIntake } from './marketplace-intake.service';
import { MarketplaceWeb } from './marketplace-web';
import { marketplaceOf } from './registry';

const MINUTE = 60_000;
const DAY = 86_400_000;
/** How far back a new connection reads: enough to see that it works, and nothing that was dealt with long ago. */
export const FIRST_MS = DAY;
/** IndiaMART gives at most 7 days in one call. What is older after a long pause is not fetched. */
const MOST_BACK_MS = 7 * DAY - 10 * MINUTE;
/** New leads of one connection in one run. */
const MOST_ROWS = 500;
const WAIT_MINUTES = 30;
const MOST_WAIT_MINUTES = 60;
const AT_ONCE = 5;
/** No marketplace is asked twice within this, whoever presses what. IndiaMART refuses a second call in 5 minutes. */
export const LEAST_GAP_MS = 5.5 * MINUTE;

export const storedKeys = (keys: Keys) => encryptSecret(JSON.stringify(keys), getSmtpCredentialsKey());
export function readKeys(stored: string): Keys | null {
  try {
    return JSON.parse(decryptSecretWithKeys(stored, getSmtpCredentialsKeys()).plaintext) as Keys;
  } catch {
    return null;
  }
}
const after = (now: Date, minutes: number) => new Date(now.getTime() + minutes * MINUTE);

/** Fetches the enquiries of marketplaces that do not send them (#1174), and of IndiaMART as a second way. */
@Injectable()
export class MarketplaceFetcher {
  private readonly logger = new Logger(MarketplaceFetcher.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly forms: PublicFormsService,
    private readonly marketplaces: MarketplaceIntake,
    private readonly web: MarketplaceWeb,
  ) {}

  /** Every connection whose time has come. One that fails does not hold up the others. */
  async sweep(now = new Date()): Promise<void> {
    const due = await TenantContext.runWithSystemAccess(async () => await this.prisma.crmMarketplace.findMany({ where: { active: true, credentials: { not: null }, nextFetchAt: { lte: now } }, orderBy: { nextFetchAt: 'asc' }, take: 300 }));
    for (let at = 0; at < due.length; at += AT_ONCE) {
      await Promise.all(
        due.slice(at, at + AT_ONCE).map((connection) =>
          TenantContext.run({ companyId: connection.companyId, inRLSTx: false, systemAccess: false }, async () => {
            try {
              await this.one(connection, now);
            } catch (error) {
              this.logger.error(`Connection ${connection.id} (${connection.marketplace}) failed: ${error instanceof Error ? error.message : String(error)}`);
            }
          }),
        ),
      );
    }
  }

  private async one(connection: CrmMarketplace, now: Date): Promise<void> {
    const fetch = marketplaceOf(connection.marketplace)?.fetch;
    if (!fetch) return;
    // Its next turn is taken before it is asked: two workers at once, or a server that stops here, ask no second time.
    const turn = await this.prisma.crmMarketplace.updateMany({ where: { id: connection.id, active: true, credentials: connection.credentials, nextFetchAt: connection.nextFetchAt }, data: { nextFetchAt: after(now, fetch.everyMinutes), triedAt: now } });
    if (turn.count === 0) return;
    // Switched off for the company or the shop: looked at again on its next turn.
    if (!(await this.forms.takes(connection.companyId, connection.shopId, 'marketplaces'))) return;

    const from = new Date(Math.max((connection.fetchedTo ?? new Date(now.getTime() - FIRST_MS)).getTime() - fetch.overlapMinutes * MINUTE, now.getTime() - MOST_BACK_MS));
    let enquiries: Enquiry[];
    try {
      const keys = readKeys(connection.credentials!);
      if (!keys) throw new MarketplaceRefusal('KEY');
      enquiries = await fetch.read((address, query) => this.web.ask(address, query), keys, from, now);
    } catch (error) {
      if (!(error instanceof MarketplaceRefusal)) throw error;
      await this.refused(connection, error.why, fetch.everyMinutes, now);
      return;
    }
    // Whole days are read, so the first one also brings what was there long before the shop connected.
    const oldest = connection.createdAt.getTime() - FIRST_MS;
    const { all } = await this.marketplaces.take(connection, marketplaceOf(connection.marketplace)!, enquiries.filter((one) => !one.at || one.at.getTime() >= oldest), MOST_ROWS, now);
    // With some left over, the same time is read again: those that were taken are known by then.
    await this.write(connection, { answeredAt: now, failures: 0, lastError: null, ...(all ? { fetchedTo: now } : {}) });
  }

  private async refused(connection: CrmMarketplace, why: Refusal, everyMinutes: number, now: Date): Promise<void> {
    const { name } = marketplaceOf(connection.marketplace)!;
    const failures = connection.failures + 1;
    const next = why === 'KEY' ? null : why === 'WAIT' ? after(now, WAIT_MINUTES) : after(now, Math.min(everyMinutes * 2 ** Math.min(failures - 1, 5), MOST_WAIT_MINUTES));
    // Once for each row of failures, so that a marketplace that is down for a day does not fill the log.
    if (failures === 1 || why === 'KEY') this.logger.warn(`${name} refused connection ${connection.id}: ${why}`);
    await this.write(connection, { failures, lastError: inWords(name, why), nextFetchAt: next });
  }

  /** Unless the shop entered other keys or disconnected while it was asked. */
  private async write(connection: CrmMarketplace, data: { failures: number; lastError: string | null; answeredAt?: Date; fetchedTo?: Date; nextFetchAt?: Date | null }): Promise<void> {
    await this.prisma.crmMarketplace.updateMany({ where: { id: connection.id, credentials: connection.credentials }, data });
  }
}
