import { Injectable } from '@nestjs/common';
import { AuditAction, type HrBankConnection } from '@prisma/client';
import { decryptSecret, encryptSecret } from '../../../common/crypto/secret-cipher';
import type { RequestUser } from '../../../common/types/request-user';
import { runSerializableTxWithRetry } from '../../../common/utils/serializable-tx';
import { requireCompanyId } from '../../../common/utils/shop-scope';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { assertSignedIn } from '../../hr-setup/hr-attendance.guard';
import { refused } from '../../hr-setup/refusals';
import { money } from '../statutory/pay-view';
import type { BankSettingsDto, SaveBankConnectionDto } from './bank.dto';
import { BankConnectors } from './banks';
import type { BankLogin } from './connector';
import { assertOwnerPays, noBankKey, notConnected, paymentsOpen } from './refusals';

/** The paying accounts are sealed with a key of their own and nothing else opens them. */
const bankKey = (): string => {
  const key = process.env.BANK_PAY_KEY?.trim();
  if (!key) throw noBankKey();
  return key;
};

export const loginOf = ({ sealed, ifsc }: Pick<HrBankConnection, 'sealed' | 'ifsc'>): BankLogin => ({ account: (JSON.parse(decryptSecret(sealed, bankKey())) as { account: string }).account, ifsc });

/** The one bank from which a company pays salaries. Only the Owner sees and changes it. */
@Injectable()
export class BankConnectionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly connectors: BankConnectors,
  ) {}

  async of(user: RequestUser): Promise<BankSettingsDto> {
    assertOwnerPays(user);
    const found = await this.prisma.hrBankConnection.findUnique({ where: { companyId: requireCompanyId(user) } });
    const banks = this.connectors.choices();
    return {
      banks,
      connection: found && {
        bank: found.bank, name: banks.find(({ code }) => code === found.bank)?.name ?? found.bank, isOn: found.isOn, accountEnding: found.accountEnding,
        ifsc: found.ifsc, monthlyLimit: money(found.monthlyLimit), testedAt: found.testedAt?.toISOString() ?? null,
      },
    };
  }

  async save(user: RequestUser, { bank, account, ifsc: typed, monthlyLimit, isOn }: SaveBankConnectionDto): Promise<BankSettingsDto> {
    this.assertMay(user);
    const companyId = requireCompanyId(user);
    const ifsc = typed.toUpperCase();
    if (!this.connectors.of(bank)) throw refused('bank', 'This bank cannot be connected yet.');
    if (Number(monthlyLimit) <= 0) throw refused('monthlyLimit', 'The limit is more than nothing.');
    const key = bankKey();

    await runSerializableTxWithRetry(this.prisma, async (tx) => {
      const before = await tx.hrBankConnection.findUnique({ where: { companyId } });
      if (!account && before?.bank !== bank) throw refused('account', 'Type the account number.');
      const sealed = account ? encryptSecret(JSON.stringify({ account }), key) : before!.sealed;
      const isOther = !before || before.bank !== bank || before.ifsc !== ifsc || (!!account && loginOf(before).account !== account);
      // Another bank would not know what the one before holds, and the app would send it again.
      if (before && isOther && (await tx.hrBankAttempt.findFirst({ where: { companyId, OR: [{ state: { in: ['QUEUED', 'SENDING', 'AT_BANK', 'AWAITING_APPROVAL'] } }, { nextCheckAt: { not: null } }] }, select: { id: true } }))) {
        throw paymentsOpen();
      }
      const data = { bank, isOn, sealed, accountEnding: account ? account.slice(-4) : before!.accountEnding, ifsc, monthlyLimit, changedById: user.id, changedAt: new Date(), ...(isOther && { testedAt: null }) };
      await tx.hrBankConnection.upsert({ where: { companyId }, create: { companyId, ...data }, update: data });
    });
    await this.audit.logRequired({ companyId, userId: user.id, action: AuditAction.UPDATE, entityType: 'PAYROLL_BANK_CONNECTION', entityId: companyId, newValues: { bank, isOn } });
    return this.of(user);
  }

  /** Asks the bank. Nothing is paid before this has passed once for the account as it is. */
  async test(user: RequestUser): Promise<{ ok: boolean; message: string }> {
    this.assertMay(user);
    const companyId = requireCompanyId(user);
    const found = await this.prisma.hrBankConnection.findUnique({ where: { companyId } });
    const connector = found && this.connectors.of(found.bank);
    if (!found || !connector) throw notConnected();
    const answer = await connector.test(loginOf(found)).catch(() => ({ ok: false, message: 'The bank did not answer. Try again later.' }));
    // Not when somebody has changed it meanwhile.
    if (answer.ok) await this.prisma.hrBankConnection.updateMany({ where: { companyId, changedAt: found.changedAt }, data: { testedAt: new Date() } });
    return answer;
  }

  private assertMay(user: RequestUser): void {
    assertSignedIn(user);
    assertOwnerPays(user);
  }
}
