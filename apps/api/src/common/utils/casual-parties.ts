import { BadRequestException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';

/**
 * Casual parties: buyers and sellers dealt with once, who are not added to the customer or supplier master. Each
 * document is booked to one shared record (the plant's walk-in customer, the company's One Time Supplier) and keeps
 * the person's own name and contact details on itself.
 */

/** The plant's walk-in customer: one per shop, made on first use (also by the POS). */
export const WALK_IN_CUSTOMER_CODE = 'WALK-IN';
export const WALK_IN_CUSTOMER_NAME = 'Walk-in customer';

/** The company's one-time supplier: one per company, made on first use. */
export const ONE_TIME_SUPPLIER_CODE = 'ONE-TIME';
export const ONE_TIME_SUPPLIER_NAME = 'One Time Supplier';

const NAME_MAX = 120;
const EMAIL_MAX = 254;
/** A mobile or phone number as typed: digits with an optional leading +, and spaces, dashes or brackets between. */
const PHONE_PATTERN = /^\+?[0-9(][0-9\s\-()]*$/;
/** Deliberately loose (the address is only used to send the PO); class-validator's IsEmail checks the DTO first. */
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

type Db = Prisma.TransactionClient;

/** Collapse inner whitespace and trim; '' becomes null. */
function clean(value: string | null | undefined): string | null {
  const text = (value ?? '').replace(/\s+/g, ' ').trim();
  return text || null;
}

/** A person's name: required, at most 120 characters. */
export function partyName(value: string | null | undefined, label: string): string {
  const name = clean(value);
  if (!name) throw new BadRequestException(`Enter the ${label}`);
  if (name.length > NAME_MAX) throw new BadRequestException(`The ${label} is too long (at most ${NAME_MAX} characters)`);
  return name;
}

/**
 * A mobile number as stored: spaces, dashes and brackets taken out (+91 98765-43210 → +919876543210), 7 to 15 digits
 * (E.164 allows 15). Empty is null unless required.
 */
export function partyPhone(value: string | null | undefined, label: string, required = false): string | null {
  const raw = clean(value);
  if (!raw) {
    if (required) throw new BadRequestException(`Enter the ${label}`);
    return null;
  }
  if (!PHONE_PATTERN.test(raw)) throw new BadRequestException(`The ${label} can only have digits, spaces, dashes and a leading +`);
  const compact = raw.replace(/[\s\-()]/g, '');
  const digits = compact.replace(/^\+/, '');
  if (digits.length < 7 || digits.length > 15) throw new BadRequestException(`The ${label} must have 7 to 15 digits`);
  return compact;
}

/** An email address, lower-cased; empty is null. */
export function partyEmail(value: string | null | undefined, label: string): string | null {
  const email = clean(value)?.toLowerCase() ?? null;
  if (!email) return null;
  if (email.length > EMAIL_MAX || !EMAIL_PATTERN.test(email)) throw new BadRequestException(`The ${label} is not a valid email address`);
  return email;
}

/**
 * The walk-in buyer's details for an invoice: the mobile number is optional, and the name is required unless the
 * caller says otherwise (a POS sale may leave it blank: the bill then shows "Walk-in customer").
 */
export function walkInDetails(input: { walkInName?: string | null; walkInPhone?: string | null }, nameRequired = true) {
  return {
    walkInName: nameRequired || clean(input.walkInName) ? partyName(input.walkInName, "walk-in customer's name") : null,
    walkInPhone: partyPhone(input.walkInPhone, "walk-in customer's mobile number"),
  };
}

/** A one-time supplier's details for a purchase order: name and mobile number required, email optional. */
export function oneTimeSupplierDetails(input: { oneTimeSupplierName?: string | null; oneTimeSupplierPhone?: string | null; oneTimeSupplierEmail?: string | null }) {
  return {
    oneTimeSupplierName: partyName(input.oneTimeSupplierName, "one-time supplier's name"),
    oneTimeSupplierPhone: partyPhone(input.oneTimeSupplierPhone, "one-time supplier's mobile number", true),
    oneTimeSupplierEmail: partyEmail(input.oneTimeSupplierEmail, "one-time supplier's email"),
  };
}

/** Whether a customer is a plant's walk-in customer. */
export function isWalkInCustomer(customer: { customerCode?: string | null } | null | undefined): boolean {
  return customer?.customerCode === WALK_IN_CUSTOMER_CODE;
}

/** Whether a supplier is the company's One Time Supplier record. */
export function isOneTimeSupplier(supplier: { supplierCode?: string | null } | null | undefined): boolean {
  return supplier?.supplierCode === ONE_TIME_SUPPLIER_CODE;
}

/** The shop's walk-in customer, made (or switched back on) if need be. */
export function walkInCustomerFor(db: Db, shopId: string, userId: string | null) {
  return db.customer.upsert({
    where: { shopId_customerCode: { shopId, customerCode: WALK_IN_CUSTOMER_CODE } },
    update: { isActive: true },
    create: { shopId, customerCode: WALK_IN_CUSTOMER_CODE, customerName: WALK_IN_CUSTOMER_NAME, isActive: true, createdById: userId },
  });
}

/**
 * The company's One Time Supplier record, made on first use. One that was deleted or switched off is brought back,
 * so a one-time order always has it to book to.
 */
export function oneTimeSupplierFor(db: Db, companyId: string, userId: string | null) {
  return db.supplier.upsert({
    where: { companyId_supplierCode: { companyId, supplierCode: ONE_TIME_SUPPLIER_CODE } },
    update: { isActive: true, deletedAt: null },
    create: { companyId, supplierCode: ONE_TIME_SUPPLIER_CODE, supplierName: ONE_TIME_SUPPLIER_NAME, isActive: true, createdById: userId },
    select: { id: true, supplierName: true, supplierCode: true },
  });
}

/** The one-time details a purchase order carries (null when it is for a regular supplier). */
export type OneTimeSupplierFields = {
  oneTimeSupplierName?: string | null;
  oneTimeSupplierPhone?: string | null;
  oneTimeSupplierEmail?: string | null;
};

/**
 * How a supplier shows on a document from a purchase order: the one-time supplier's own name when the order was for
 * one ("Ravi Traders (one-time supplier)"), else the supplier name given.
 */
export function supplierDisplayName(supplierName: string, po: OneTimeSupplierFields | null | undefined): string {
  return po?.oneTimeSupplierName ? `${po.oneTimeSupplierName} (one-time supplier)` : supplierName;
}

/** The contact lines a document prints for a one-time supplier: mobile and email, when given. */
export function oneTimeSupplierLines(po: OneTimeSupplierFields | null | undefined): string[] {
  if (!po?.oneTimeSupplierName) return [];
  return [po.oneTimeSupplierPhone ? `Mobile: ${po.oneTimeSupplierPhone}` : '', po.oneTimeSupplierEmail ? `Email: ${po.oneTimeSupplierEmail}` : ''].filter(Boolean);
}

/** The one-time supplier columns of a purchase order, for documents made from it (receipts, bills). */
export const ONE_TIME_SUPPLIER_SELECT = { oneTimeSupplierName: true, oneTimeSupplierPhone: true, oneTimeSupplierEmail: true } as const;
