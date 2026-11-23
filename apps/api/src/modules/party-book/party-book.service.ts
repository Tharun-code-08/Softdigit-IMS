import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import type { RequestUser } from '../../common/types/request-user';
import { isValidGstin } from '../../common/utils/gstin';
import { verifyShopInTenant } from '../../common/utils/shop-access';
import { requireCompanyId } from '../../common/utils/shop-scope';
import { PrismaService } from '../../prisma/prisma.service';
import type { CreatePartyAddressDto, CreatePartyContactDto, UpdatePartyAddressDto, UpdatePartyContactDto } from './dto/party-book.dto';

export type PartyType = 'customer' | 'supplier';
type Party = { type: PartyType; id: string; companyId: string };
const owner = (p: Party) => (p.type === 'customer' ? { customerId: p.id } : { supplierId: p.id });
/** Rows of this kind of party only (a customer route never reaches a supplier's address). */
const ownedBy = (type: PartyType) => (type === 'customer' ? { customerId: { not: null } } : { supplierId: { not: null } });
const blank = (v: string | null | undefined) => (v === undefined ? undefined : v?.trim() || null);

/**
 * B2.3a: the address book and contacts of a customer or supplier. The party's own address fields
 * are its main billing address and come first; these are the others (branches, warehouses, sites),
 * each with its own state and GSTIN.
 */
@Injectable()
export class PartyBookService {
  constructor(private readonly prisma: PrismaService) {}

  async addresses(user: RequestUser, type: PartyType, partyId: string) {
    const party = await this.party(user, type, partyId);
    const row = type === 'customer'
      ? await this.prisma.customer.findUnique({ where: { id: partyId }, select: { customerName: true, street: true, city: true, state: true, postalCode: true, country: true, taxId: true, phone: true } })
      : await this.prisma.supplier.findUnique({ where: { id: partyId }, select: { supplierName: true, street: true, city: true, state: true, postalCode: true, country: true, taxId: true, phone: true } });
    const addresses = await this.prisma.partyAddress.findMany({ where: { companyId: party.companyId, ...owner(party) }, orderBy: [{ isActive: 'desc' }, { label: 'asc' }] });
    return {
      /** The party's own address: its main billing address (edited on the party itself). */
      main: row ? { line1: row.street, city: row.city, state: row.state, postalCode: row.postalCode, country: row.country, gstin: row.taxId, phone: row.phone } : null,
      addresses,
    };
  }

  async createAddress(user: RequestUser, type: PartyType, partyId: string, dto: CreatePartyAddressDto) {
    const party = await this.party(user, type, partyId);
    const data = this.addressData(dto, null);
    return this.prisma.$transaction(async (tx) => {
      if (data.isDefaultShipping) await tx.partyAddress.updateMany({ where: { companyId: party.companyId, ...owner(party), isDefaultShipping: true }, data: { isDefaultShipping: false } });
      return tx.partyAddress.create({ data: { ...data, label: dto.label.trim(), line1: dto.line1.trim(), companyId: party.companyId, ...owner(party), createdById: user.id } });
    });
  }

  async updateAddress(user: RequestUser, type: PartyType, addressId: string, dto: UpdatePartyAddressDto) {
    const current = await this.prisma.partyAddress.findFirst({ where: { id: addressId, companyId: requireCompanyId(user), ...ownedBy(type) } });
    if (!current) throw new NotFoundException('Address not found');
    await this.party(user, type, (current.customerId ?? current.supplierId)!);
    const data = this.addressData(dto, current);
    return this.prisma.$transaction(async (tx) => {
      if (data.isDefaultShipping) {
        await tx.partyAddress.updateMany({
          where: { companyId: current.companyId, customerId: current.customerId, supplierId: current.supplierId, isDefaultShipping: true, id: { not: addressId } },
          data: { isDefaultShipping: false },
        });
      }
      return tx.partyAddress.update({ where: { id: addressId }, data: { ...data, label: dto.label?.trim(), line1: dto.line1?.trim() } });
    });
  }

  async removeAddress(user: RequestUser, type: PartyType, addressId: string) {
    const current = await this.prisma.partyAddress.findFirst({ where: { id: addressId, companyId: requireCompanyId(user), ...ownedBy(type) } });
    if (!current) throw new NotFoundException('Address not found');
    await this.party(user, type, (current.customerId ?? current.supplierId)!);
    await this.prisma.partyAddress.delete({ where: { id: addressId } });
    return { id: addressId, deleted: true };
  }

  async contacts(user: RequestUser, type: PartyType, partyId: string) {
    const party = await this.party(user, type, partyId);
    return this.prisma.partyContact.findMany({ where: { companyId: party.companyId, ...owner(party) }, orderBy: [{ isPrimary: 'desc' }, { isActive: 'desc' }, { name: 'asc' }] });
  }

  async createContact(user: RequestUser, type: PartyType, partyId: string, dto: CreatePartyContactDto) {
    const party = await this.party(user, type, partyId);
    return this.prisma.$transaction(async (tx) => {
      if (dto.isPrimary) await tx.partyContact.updateMany({ where: { companyId: party.companyId, ...owner(party), isPrimary: true }, data: { isPrimary: false } });
      return tx.partyContact.create({
        data: {
          companyId: party.companyId,
          ...owner(party),
          name: dto.name.trim(),
          designation: blank(dto.designation) ?? null,
          email: blank(dto.email)?.toLowerCase() ?? null,
          phone: blank(dto.phone) ?? null,
          isPrimary: dto.isPrimary ?? false,
          isActive: dto.isActive ?? true,
          createdById: user.id,
        },
      });
    });
  }

  async updateContact(user: RequestUser, type: PartyType, contactId: string, dto: UpdatePartyContactDto) {
    const current = await this.prisma.partyContact.findFirst({ where: { id: contactId, companyId: requireCompanyId(user), ...ownedBy(type) } });
    if (!current) throw new NotFoundException('Contact not found');
    await this.party(user, type, (current.customerId ?? current.supplierId)!);
    return this.prisma.$transaction(async (tx) => {
      if (dto.isPrimary) {
        await tx.partyContact.updateMany({ where: { companyId: current.companyId, customerId: current.customerId, supplierId: current.supplierId, isPrimary: true, id: { not: contactId } }, data: { isPrimary: false } });
      }
      return tx.partyContact.update({
        where: { id: contactId },
        data: { name: dto.name?.trim(), designation: blank(dto.designation), email: blank(dto.email)?.toLowerCase() ?? (dto.email === null ? null : undefined), phone: blank(dto.phone), isPrimary: dto.isPrimary, isActive: dto.isActive },
      });
    });
  }

  async removeContact(user: RequestUser, type: PartyType, contactId: string) {
    const current = await this.prisma.partyContact.findFirst({ where: { id: contactId, companyId: requireCompanyId(user), ...ownedBy(type) } });
    if (!current) throw new NotFoundException('Contact not found');
    await this.party(user, type, (current.customerId ?? current.supplierId)!);
    await this.prisma.partyContact.delete({ where: { id: contactId } });
    return { id: contactId, deleted: true };
  }

  /** The customer (in a shop the user may act in) or supplier of the user's company. */
  private async party(user: RequestUser, type: PartyType, id: string): Promise<Party> {
    const companyId = requireCompanyId(user);
    if (type === 'customer') {
      const customer = await this.prisma.customer.findFirst({ where: { id, shop: { companyId } }, select: { id: true, shopId: true } });
      if (!customer) throw new NotFoundException('Customer not found');
      await verifyShopInTenant(this.prisma, user, customer.shopId);
      return { type, id, companyId };
    }
    const supplier = await this.prisma.supplier.findFirst({ where: { id, companyId, deletedAt: null }, select: { id: true } });
    if (!supplier) throw new NotFoundException('Supplier not found');
    return { type, id, companyId };
  }

  /** An address's columns after this change, checked as a whole. */
  private addressData(dto: UpdatePartyAddressDto, current: { isBilling: boolean; isShipping: boolean; isDefaultShipping: boolean } | null) {
    const isBilling = dto.isBilling ?? current?.isBilling ?? false;
    const isShipping = dto.isShipping ?? current?.isShipping ?? true;
    const isDefaultShipping = dto.isDefaultShipping ?? (current?.isDefaultShipping ?? false);
    if (!isBilling && !isShipping) throw new BadRequestException('An address is for billing, shipping or both');
    if (isDefaultShipping && !isShipping) throw new BadRequestException('The default shipping address must take shipments');
    const gstin = blank(dto.gstin)?.toUpperCase();
    if (gstin && !isValidGstin(gstin)) throw new BadRequestException('That GSTIN is not valid');
    return {
      isBilling,
      isShipping,
      // Unshipping an address drops its default.
      isDefaultShipping: isShipping ? isDefaultShipping : false,
      line2: blank(dto.line2),
      city: blank(dto.city),
      state: blank(dto.state),
      postalCode: blank(dto.postalCode),
      country: blank(dto.country),
      gstin: gstin === undefined ? undefined : gstin,
      phone: blank(dto.phone),
      isActive: dto.isActive,
    };
  }
}
