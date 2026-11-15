import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditAction, BankGuaranteeKind, BankGuaranteeStatus, GlPartyType, Prisma } from '@prisma/client';
import type { RequestUser } from '../../../common/types/request-user';
import { businessDate, DEFAULT_TIME_ZONE, isValidTimeZone } from '../../../common/utils/business-date';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { guaranteeState, guaranteeSummary } from './bank-guarantees';

const DAY_MS = 24 * 60 * 60 * 1000;
const iso = (d: Date) => d.toISOString().slice(0, 10);
const dateOnly = (s: string) => new Date(`${s.slice(0, 10)}T00:00:00.000Z`);
const p2002 = (error: unknown) => error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';

export type BankGuaranteeInput = {
  kind: BankGuaranteeKind;
  guaranteeNumber: string;
  bankAccountId?: string | null;
  bankName?: string | null;
  branch?: string | null;
  partyType?: GlPartyType | null;
  partyId?: string | null;
  beneficiary: string;
  purpose?: string | null;
  amount: number;
  issueDate: string;
  expiryDate: string;
  claimExpiryDate?: string | null;
  marginMoney?: number;
  charges?: number;
  fixedDepositNumber?: string | null;
  notes?: string | null;
};

const include = { bankAccount: { select: { id: true, bankName: true, accountNumber: true } } } as const;
type Row = Prisma.BankGuaranteeGetPayload<{ include: typeof include }>;

/**
 * The bank guarantee register (accounting roadmap slice 5.2c): guarantees given (issued by our bank for a customer, a
 * supplier, a tender) and received (in our favour), with validity, claim period, margin money and charges; which
 * expire soon or have lapsed; released, invoked or cancelled. A register only: nothing posts to the ledger.
 */
@Injectable()
export class BankGuaranteesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async list(companyId: string, query: { kind?: BankGuaranteeKind; status?: BankGuaranteeStatus | 'ALL'; expiringWithinDays?: number }) {
    const today = await this.today(companyId);
    const status = query.status ?? 'ALL';
    const [rows, active] = await Promise.all([
      this.prisma.bankGuarantee.findMany({
        where: {
          companyId,
          ...(query.kind ? { kind: query.kind } : {}),
          ...(status !== 'ALL' ? { status } : {}),
          ...(query.expiringWithinDays ? { status: BankGuaranteeStatus.ACTIVE, expiryDate: { lte: new Date(today.getTime() + query.expiringWithinDays * DAY_MS) } } : {}),
        },
        orderBy: [{ expiryDate: 'asc' }, { createdAt: 'asc' }],
        take: 1000,
        include,
      }),
      this.prisma.bankGuarantee.findMany({
        where: { companyId, status: BankGuaranteeStatus.ACTIVE },
        select: { kind: true, status: true, amount: true, marginMoney: true, expiryDate: true, claimExpiryDate: true },
      }),
    ]);
    const parties = await this.partyNames(rows);
    return {
      asOf: iso(today),
      rows: rows.map((r) => this.describe(r, today, parties)),
      summary: guaranteeSummary(active.map((r) => ({ ...r, state: guaranteeState(r, today).state }))),
    };
  }

  async create(user: RequestUser, companyId: string, dto: BankGuaranteeInput) {
    const data = await this.validated(companyId, dto);
    let row: { id: string };
    try {
      row = await this.prisma.bankGuarantee.create({ data: { companyId, kind: dto.kind, ...data, createdById: user.id } });
    } catch (error) {
      if (p2002(error)) throw new ConflictException(`A guarantee ${dto.kind === BankGuaranteeKind.GIVEN ? 'given' : 'received'} with this number is already recorded`);
      throw error;
    }
    await this.audit.logTenant(user, { action: AuditAction.CREATE, entityType: 'BANK_GUARANTEE', entityId: row.id, newValues: { kind: dto.kind, number: data.guaranteeNumber, amount: data.amount.toFixed(2) } });
    return this.one(companyId, row.id);
  }

  /** Changes an active guarantee's details, or extends it (a new expiry date). */
  async update(user: RequestUser, companyId: string, id: string, dto: Partial<Omit<BankGuaranteeInput, 'kind'>>) {
    const current = await this.prisma.bankGuarantee.findFirst({ where: { id, companyId } });
    if (!current) throw new NotFoundException('Bank guarantee not found');
    if (current.status !== BankGuaranteeStatus.ACTIVE) throw new BadRequestException('Only an active guarantee can be changed');
    const pick = <K extends keyof BankGuaranteeInput>(key: K, fallback: BankGuaranteeInput[K]) => (dto[key as keyof typeof dto] !== undefined ? (dto[key as keyof typeof dto] as BankGuaranteeInput[K]) : fallback);
    const data = await this.validated(companyId, {
      kind: current.kind,
      guaranteeNumber: pick('guaranteeNumber', current.guaranteeNumber),
      bankAccountId: pick('bankAccountId', current.bankAccountId),
      bankName: pick('bankName', current.bankName),
      branch: pick('branch', current.branch),
      partyType: pick('partyType', current.partyType),
      partyId: pick('partyId', current.partyId),
      beneficiary: pick('beneficiary', current.beneficiary),
      purpose: pick('purpose', current.purpose),
      amount: pick('amount', Number(current.amount)),
      issueDate: pick('issueDate', iso(current.issueDate)),
      expiryDate: pick('expiryDate', iso(current.expiryDate)),
      claimExpiryDate: pick('claimExpiryDate', current.claimExpiryDate ? iso(current.claimExpiryDate) : null),
      marginMoney: pick('marginMoney', Number(current.marginMoney)),
      charges: pick('charges', Number(current.charges)),
      fixedDepositNumber: pick('fixedDepositNumber', current.fixedDepositNumber),
      notes: pick('notes', current.notes),
    });
    try {
      await this.prisma.bankGuarantee.update({ where: { id }, data });
    } catch (error) {
      if (p2002(error)) throw new ConflictException('A guarantee with this number is already recorded');
      throw error;
    }
    const extended = iso(data.expiryDate) !== iso(current.expiryDate);
    await this.audit.logTenant(user, {
      action: AuditAction.UPDATE,
      entityType: 'BANK_GUARANTEE',
      entityId: id,
      ...(extended ? { oldValues: { expiryDate: iso(current.expiryDate) } } : {}),
      newValues: { ...(dto as Prisma.InputJsonObject), ...(extended ? { expiryDate: iso(data.expiryDate) } : {}) },
    });
    return this.one(companyId, id);
  }

  /** Closes an active guarantee: released (returned or discharged), invoked (claimed) or cancelled. */
  async close(user: RequestUser, companyId: string, id: string, status: 'RELEASED' | 'INVOKED' | 'CANCELLED', dto: { date?: string; notes?: string }) {
    const current = await this.prisma.bankGuarantee.findFirst({ where: { id, companyId }, select: { id: true, status: true, issueDate: true, notes: true } });
    if (!current) throw new NotFoundException('Bank guarantee not found');
    if (current.status !== BankGuaranteeStatus.ACTIVE) throw new BadRequestException('The guarantee is already closed');
    const closedOn = dto.date ? dateOnly(dto.date) : await this.today(companyId);
    if (closedOn < current.issueDate) throw new BadRequestException('It cannot close before it was issued');
    const notes = dto.notes?.trim() ? [current.notes, `${iso(closedOn)} ${status.toLowerCase()}: ${dto.notes.trim()}`].filter(Boolean).join('\n').slice(0, 1000) : current.notes;
    const moved = await this.prisma.bankGuarantee.updateMany({ where: { id, status: BankGuaranteeStatus.ACTIVE }, data: { status, closedOn, notes } });
    if (moved.count !== 1) throw new ConflictException('The guarantee changed meanwhile; refresh');
    await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'BANK_GUARANTEE', entityId: id, newValues: { status, closedOn: iso(closedOn) } });
    return this.one(companyId, id);
  }

  // ---------------------------------------------------------------- helpers

  private async one(companyId: string, id: string) {
    const row = await this.prisma.bankGuarantee.findFirst({ where: { id, companyId }, include });
    if (!row) throw new NotFoundException('Bank guarantee not found');
    return this.describe(row, await this.today(companyId), await this.partyNames([row]));
  }

  private describe(r: Row, today: Date, parties: Map<string, string>) {
    const { state, daysToExpiry } = guaranteeState(r, today);
    return {
      id: r.id,
      kind: r.kind,
      guaranteeNumber: r.guaranteeNumber,
      bankAccountId: r.bankAccountId,
      bankAccount: r.bankAccount,
      bankName: r.bankName,
      branch: r.branch,
      partyType: r.partyType,
      partyId: r.partyId,
      partyName: r.partyId ? (parties.get(r.partyId) ?? null) : null,
      beneficiary: r.beneficiary,
      purpose: r.purpose,
      amount: r.amount.toFixed(2),
      issueDate: iso(r.issueDate),
      expiryDate: iso(r.expiryDate),
      claimExpiryDate: r.claimExpiryDate ? iso(r.claimExpiryDate) : null,
      marginMoney: r.marginMoney.toFixed(2),
      charges: r.charges.toFixed(2),
      fixedDepositNumber: r.fixedDepositNumber,
      status: r.status,
      state,
      daysToExpiry,
      closedOn: r.closedOn ? iso(r.closedOn) : null,
      notes: r.notes,
      createdAt: r.createdAt,
    };
  }

  private async partyNames(rows: { partyType: GlPartyType | null; partyId: string | null }[]) {
    const ids = (type: GlPartyType) => [...new Set(rows.filter((r) => r.partyType === type && r.partyId).map((r) => r.partyId!))];
    const [customers, suppliers] = await Promise.all([
      ids(GlPartyType.CUSTOMER).length ? this.prisma.customer.findMany({ where: { id: { in: ids(GlPartyType.CUSTOMER) } }, select: { id: true, customerName: true } }) : [],
      ids(GlPartyType.SUPPLIER).length ? this.prisma.supplier.findMany({ where: { id: { in: ids(GlPartyType.SUPPLIER) } }, select: { id: true, supplierName: true } }) : [],
    ]);
    return new Map<string, string>([...customers.map((c) => [c.id, c.customerName] as const), ...suppliers.map((s) => [s.id, s.supplierName] as const)]);
  }

  private async validated(companyId: string, dto: BankGuaranteeInput) {
    const issueDate = dateOnly(dto.issueDate);
    const expiryDate = dateOnly(dto.expiryDate);
    const claimExpiryDate = dto.claimExpiryDate ? dateOnly(dto.claimExpiryDate) : null;
    if (expiryDate < issueDate) throw new BadRequestException('It expires before it is issued');
    if (claimExpiryDate && claimExpiryDate < expiryDate) throw new BadRequestException('The claim period ends before the guarantee expires');
    const amount = new Prisma.Decimal(dto.amount);
    const marginMoney = new Prisma.Decimal(dto.marginMoney ?? 0);
    if (marginMoney.gt(amount)) throw new BadRequestException('The margin money is more than the guarantee');
    let bankName = dto.bankName?.trim() || null;
    if (dto.bankAccountId) {
      if (dto.kind !== BankGuaranteeKind.GIVEN) throw new BadRequestException('Only a guarantee given is issued against your bank account');
      const bank = await this.prisma.companyBankAccount.findFirst({ where: { id: dto.bankAccountId, companyId }, select: { bankName: true } });
      if (!bank) throw new NotFoundException('Bank account not found');
      bankName = bankName ?? bank.bankName;
    }
    if (!bankName) throw new BadRequestException('Give the issuing bank');
    if (Boolean(dto.partyType) !== Boolean(dto.partyId)) throw new BadRequestException('Give both the kind of party and the party, or neither');
    if (dto.partyType === GlPartyType.CUSTOMER && !(await this.prisma.customer.findFirst({ where: { id: dto.partyId!, shop: { companyId } }, select: { id: true } }))) {
      throw new NotFoundException('Customer not found');
    }
    if (dto.partyType === GlPartyType.SUPPLIER && !(await this.prisma.supplier.findFirst({ where: { id: dto.partyId!, companyId }, select: { id: true } }))) {
      throw new NotFoundException('Supplier not found');
    }
    return {
      guaranteeNumber: dto.guaranteeNumber.trim(),
      bankAccountId: dto.bankAccountId ?? null,
      bankName,
      branch: dto.branch?.trim() || null,
      partyType: dto.partyType ?? null,
      partyId: dto.partyId ?? null,
      beneficiary: dto.beneficiary.trim(),
      purpose: dto.purpose?.trim() || null,
      amount,
      issueDate,
      expiryDate,
      claimExpiryDate,
      marginMoney,
      charges: new Prisma.Decimal(dto.charges ?? 0),
      fixedDepositNumber: dto.fixedDepositNumber?.trim() || null,
      notes: dto.notes?.trim() || null,
    };
  }

  private async today(companyId: string): Promise<Date> {
    const regional = await this.prisma.tenantRegionalSettings.findUnique({ where: { companyId }, select: { timeZone: true } });
    return businessDate(new Date(), isValidTimeZone(regional?.timeZone) ? regional!.timeZone : DEFAULT_TIME_ZONE);
  }
}
