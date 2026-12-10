import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditAction, GstinLookup, GstinCheckFailure } from '@prisma/client';
import { ONE_TIME_SUPPLIER_CODE, WALK_IN_CUSTOMER_CODE } from '../../../common/utils/casual-parties';
import { isValidGstin } from '../../../common/utils/gstin';
import type { RequestUser } from '../../../common/types/request-user';
import { requireCompanyId, shopIdsForUser } from '../../../common/utils/shop-scope';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { CustomersService } from '../../customers/customers.service';
import { SuppliersService } from '../../suppliers/suppliers.service';
import type { UpdateCustomerDto } from '../../customers/dto/update-customer.dto';
import type { UpdateSupplierDto } from '../../suppliers/dto/update-supplier.dto';
import { gstinState, normaliseGstin, type PartyGstinState } from './party-gstins.service';
import type { ListPartyTaxDto, UpdatePartyTaxIdentityDto } from './party-tax-identity.dto';

const PROBLEMS: PartyGstinState[] = ['CANCELLED', 'SUSPENDED', 'INACTIVE', 'REFUSED', 'INVALID'];

export type PartyTaxRow = {
  partyType: 'CUSTOMER' | 'SUPPLIER';
  partyId: string;
  partyName: string;
  partyCode: string;
  /** The tax id as stored (a GSTIN, or a foreign party's tax id); null when none. */
  taxId: string | null;
  pan: string | null;
  /** Suppliers only. */
  tdsSection: { id: string; code: string; name: string } | null;
  /** NONE: no GSTIN. Otherwise what the GST portal last said (UNCHECKED until the first check). */
  state: PartyGstinState | 'NONE';
  legalName: string | null;
};

/**
 * Party tax identity (Compliance): every active customer's and supplier's GSTIN, PAN and (suppliers) TDS section,
 * with the GSTIN's state from the GST portal's last answer. The customer and supplier tables belong to Inventory, so
 * an edit goes through their own services and Compliance writes none of those rows itself.
 */
@Injectable()
export class PartyTaxIdentityService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly customers: CustomersService,
    private readonly suppliers: SuppliersService,
    private readonly audit: AuditService,
  ) {}

  /** One company's parties; `only` narrows it to one party (an edit returns just that row, even when the party is switched off). */
  private async rows(user: RequestUser, only?: { type: 'customers' | 'suppliers'; id: string }): Promise<PartyTaxRow[]> {
    const companyId = requireCompanyId(user);
    // Customers belong to a shop, so a shop-scoped user sees only theirs (the customer list does the same); suppliers are company-wide.
    const shops = shopIdsForUser(user);
    const [customers, suppliers] = await Promise.all([
      only?.type === 'suppliers' ? [] : this.prisma.customer.findMany({
        where: { shop: { companyId }, ...(shops ? { shopId: { in: shops } } : {}), ...(only ? { id: only.id } : { isActive: true }), customerCode: { not: WALK_IN_CUSTOMER_CODE } },
        select: { id: true, customerName: true, customerCode: true, taxId: true, pan: true },
        orderBy: { customerName: 'asc' },
      }),
      only?.type === 'customers' ? [] : this.prisma.supplier.findMany({
        where: { companyId, ...(only ? { id: only.id } : { isActive: true }), deletedAt: null, supplierCode: { not: ONE_TIME_SUPPLIER_CODE } },
        select: { id: true, supplierName: true, supplierCode: true, taxId: true, vatNumber: true, tdsSection: { select: { id: true, code: true, name: true } } },
        orderBy: { supplierName: 'asc' },
      }),
    ]);
    const parties = [
      ...customers.map((c) => ({ partyType: 'CUSTOMER' as const, partyId: c.id, partyName: c.customerName, partyCode: c.customerCode, taxId: c.taxId?.trim() || null, pan: c.pan?.trim() || null, tdsSection: null })),
      ...suppliers.map((s) => ({ partyType: 'SUPPLIER' as const, partyId: s.id, partyName: s.supplierName, partyCode: s.supplierCode, taxId: s.taxId?.trim() || null, pan: s.vatNumber?.trim() || null, tdsSection: s.tdsSection })),
    ];
    const valid = [...new Set(parties.map((p) => normaliseGstin(p.taxId)).filter((g): g is string => g !== null && isValidGstin(g)))];
    const [lookups, failures] = valid.length
      ? await Promise.all([this.prisma.gstinLookup.findMany({ where: { companyId, gstin: { in: valid } } }), this.prisma.gstinCheckFailure.findMany({ where: { companyId, gstin: { in: valid } } })])
      : [[] as GstinLookup[], [] as GstinCheckFailure[]];
    const lookupOf = new Map(lookups.map((l) => [l.gstin, l]));
    const failureOf = new Map(failures.map((f) => [f.gstin, f]));
    return parties.map((p) => {
      const gstin = normaliseGstin(p.taxId);
      if (!gstin) return { ...p, state: 'NONE' as const, legalName: null };
      const lookup = lookupOf.get(gstin) ?? null;
      return { ...p, state: gstinState(gstin, lookup, failureOf.get(gstin) ?? null), legalName: lookup?.legalName ?? null };
    });
  }

  async list(user: RequestUser, query: ListPartyTaxDto) {
    const all = await this.rows(user);
    const page = query.page ?? 1;
    const limit = query.limit ?? 25;
    const term = query.search?.trim().toLowerCase();
    const shown = all.filter((r) => {
      if (query.party === 'customers' && r.partyType !== 'CUSTOMER') return false;
      if (query.party === 'suppliers' && r.partyType !== 'SUPPLIER') return false;
      if (query.filter === 'missing' && r.taxId) return false;
      if (query.filter === 'problems' && !(r.state !== 'NONE' && PROBLEMS.includes(r.state))) return false;
      if (term && ![r.partyName, r.partyCode, r.taxId, r.pan].some((v) => v?.toLowerCase().includes(term))) return false;
      return true;
    });
    return {
      items: shown.slice((page - 1) * limit, page * limit),
      meta: { page, limit, total: shown.length, totalPages: Math.max(1, Math.ceil(shown.length / limit)) },
      /** Whatever the filter: parties with no GSTIN (they are B2C on a new invoice), and GSTINs the portal reports as a problem. */
      summary: {
        parties: all.length,
        missingGstin: all.filter((r) => !r.taxId).length,
        problems: all.filter((r) => r.state !== 'NONE' && PROBLEMS.includes(r.state)).length,
      },
    };
  }

  async update(user: RequestUser, type: 'customers' | 'suppliers', id: string, dto: UpdatePartyTaxIdentityDto) {
    const companyId = requireCompanyId(user);
    const taxId = dto.taxId === undefined ? undefined : dto.taxId === null ? null : dto.taxId.trim().toUpperCase() || null;
    let before: Record<string, string | null>;
    if (type === 'customers') {
      if (dto.tdsSectionId !== undefined) throw new BadRequestException('A TDS section is set on suppliers only');
      const customer = await this.prisma.customer.findFirst({ where: { id, shop: { companyId } }, select: { taxId: true, pan: true } });
      if (!customer) throw new NotFoundException('Customer not found');
      before = { taxId: customer.taxId, pan: customer.pan };
      await this.customers.update(user, id, { taxId, pan: dto.pan } as unknown as UpdateCustomerDto);
    } else {
      const supplier = await this.prisma.supplier.findFirst({ where: { id, companyId, deletedAt: null }, select: { taxId: true, vatNumber: true, tdsSectionId: true } });
      if (!supplier) throw new NotFoundException('Supplier not found');
      before = { taxId: supplier.taxId, pan: supplier.vatNumber, tdsSectionId: supplier.tdsSectionId };
      // A supplier's PAN is stored as vatNumber (apps plan S13).
      await this.suppliers.update(user, id, { taxId, vatNumber: dto.pan, tdsSectionId: dto.tdsSectionId } as unknown as UpdateSupplierDto);
    }
    const row = (await this.rows(user, { type, id })).find((r) => r.partyId === id);
    if (!row) throw new NotFoundException('Party not found');
    await this.recordChange(user, type, id, before, { taxId: row.taxId, pan: row.pan, ...(type === 'suppliers' ? { tdsSectionId: row.tdsSection?.id ?? null } : {}) });
    return row;
  }

  /** The customer and supplier edits are not audited, but a GSTIN, PAN or TDS change decides how documents are taxed, so it is. */
  private async recordChange(user: RequestUser, type: 'customers' | 'suppliers', id: string, before: Record<string, string | null>, after: Record<string, string | null>) {
    const same = (k: string) => (before[k]?.trim() || null) === (after[k]?.trim() || null);
    const changed = Object.keys(after).filter((k) => !same(k));
    if (changed.length === 0) return;
    await this.audit.logTenant(user, {
      action: AuditAction.UPDATE,
      entityType: type === 'customers' ? 'CUSTOMER_TAX_IDENTITY' : 'SUPPLIER_TAX_IDENTITY',
      entityId: id,
      oldValues: Object.fromEntries(changed.map((k) => [k, before[k] ?? null])),
      newValues: Object.fromEntries(changed.map((k) => [k, after[k] ?? null])),
    });
  }
}
