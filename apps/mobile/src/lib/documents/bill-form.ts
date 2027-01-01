import type { CompanyField, CompanyRules, OwnAnswers } from '@/lib/company-fields';
import type { PickedCustomer } from '@/lib/customer-choice';
import { lineProblems, saleItems, type SaleItem, type SaleLineDraft } from '@/lib/documents/sale-lines';
import { isAsked } from '@/lib/documents/standard-fields';
import type { FieldErrors } from '@/lib/errors';
import { WALK_IN_CUSTOMER_CODE, walkInProblem } from '@/lib/pos/walk-in';

/** The form of a new bill, and what a bill made of an order or a delivery asks for. Pure rules, tested in bill-form.test.ts. */
export type PaymentTerms = { id: string; name: string };
export type BillForm = {
  shopId: string;
  customer: PickedCustomer | null;
  /** Billed to somebody who is none of the customers: with a name of their own, and no `customer`. */
  isWalkIn: boolean;
  walkInName: string;
  walkInPhone: string;
  /** YYYY-MM-DD */
  invoiceDate: string;
  lines: SaleLineDraft[];
  /** Null: the usual ones of the customer. With its name, so that a draft can say it without a signal. */
  terms: PaymentTerms | null;
  /** Empty: from the terms. */
  dueDate: string;
  remarks: string;
  /** Somebody who may has said that it goes over the credit limit: what the server had said about it then. Empty: nobody has. */
  overLimit: string;
  /** The company's own fields, as far as somebody has touched them. */
  own: OwnAnswers;
};

type Buyer = { customerId: string } | { walkIn: true; walkInName: string; walkInPhone?: string };
/** What the totals, the day it is due and the credit limit hang on, and so what a preview is asked with. */
export type BillCore = { shopId: string; invoiceDate: string; items: SaleItem[]; paymentTermsTemplateId?: string; overrideCreditLimit?: boolean } & Buyer;
export type BillExtras = { dueDate?: string; remarks?: string; customFields?: Record<string, unknown> };
export type BillBody = BillCore & BillExtras;

export const emptyBill = (shopId: string, today: string): BillForm => ({
  shopId, customer: null, isWalkIn: false, walkInName: '', walkInPhone: '', invoiceDate: today, lines: [], terms: null, dueDate: '', remarks: '', overLimit: '', own: {},
});
/** The shop and the day alone are not worth keeping. */
export const isEmptyBill = ({ customer, isWalkIn, lines, terms, dueDate, remarks, own }: BillForm): boolean =>
  customer === null && !isWalkIn && lines.length === 0 && terms === null && dueDate === '' && remarks.trim() === '' && Object.keys(own).length === 0;

const NOT_ABOVE_LIMIT = { overLimit: '' };
/** What the credit limit was asked about is another thing now, so the "yes" to it goes. */
export const anew = (more: Partial<BillForm>): Partial<BillForm> => ({ ...more, ...NOT_ABOVE_LIMIT });

/** Who is billed. The shop's own record for walk-in customers stands for somebody with a name of their own. */
export function withBuyer(customer: PickedCustomer, takesWalkIn: boolean): Partial<BillForm> {
  const shop = customer.shopId ? { shopId: customer.shopId } : {};
  return takesWalkIn && customer.customerCode === WALK_IN_CUSTOMER_CODE ? anew({ customer: null, isWalkIn: true, ...shop }) : anew({ customer, isWalkIn: false, ...shop });
}

function buyerProblems({ customer, isWalkIn, walkInName, walkInPhone }: BillForm): FieldErrors {
  if (!isWalkIn) return customer ? {} : { customer: 'Choose the customer' };
  const name = walkInName.trim() ? walkInProblem(walkInName, null) : 'Enter the customer’s name';
  const phone = walkInProblem(null, walkInPhone);
  return { ...(name ? { walkInName: name } : {}), ...(phone ? { walkInPhone: phone } : {}) };
}

/** What a preview cannot do without. */
const coreProblems = ({ shopId, customer, isWalkIn, invoiceDate, lines }: BillForm): FieldErrors => ({
  ...(shopId ? {} : { shopId: 'Choose the shop' }),
  ...(customer || isWalkIn ? {} : { customer: 'Choose the customer' }),
  ...(invoiceDate ? {} : { invoiceDate: 'Choose a date' }),
  ...(lines.length > 0 ? lineProblems(lines) : { lines: 'Add at least one line' }),
});

/** What is missing or wrong, by the fields of the form. */
export const billProblems = (form: BillForm): FieldErrors => ({ ...coreProblems(form), ...buyerProblems(form), ...dueProblem(form.dueDate, form.invoiceDate) });
/** Both days are written so that the later one is the greater one. */
const dueProblem = (dueDate: string, from: string): FieldErrors => (dueDate && from && dueDate < from ? { dueDate: 'Not before the invoice date' } : {});

/** The totals do not hang on who the walk-in buyer is, and would be asked anew at each letter of the name. */
const SOMEBODY = 'Walk-in customer';

/** What a preview is asked with, or null while something is missing. */
export function billCore(form: BillForm): BillCore | null {
  const { shopId, customer, isWalkIn, invoiceDate, lines, terms, overLimit } = form;
  const { items } = saleItems(lines);
  if (!items || Object.keys(coreProblems(form)).length > 0) return null;
  const buyer: Buyer | null = isWalkIn ? { walkIn: true, walkInName: SOMEBODY } : customer && { customerId: customer.id };
  return buyer && { shopId, ...buyer, invoiceDate, items, ...(terms ? { paymentTermsTemplateId: terms.id } : {}), ...(overLimit ? { overrideCreditLimit: true } : {}) };
}

/** What is saved: the same bill with its buyer and its notes. The company's own fields come on top (`ownBody`). */
export function billBody(core: BillCore, form: BillForm): BillBody {
  const phone = form.walkInPhone.trim();
  return { ...core, ...(form.isWalkIn ? { walkInName: form.walkInName.trim(), ...(phone ? { walkInPhone: phone } : {}) } : {}), ...billExtras(form) };
}
export const billExtras = ({ dueDate, remarks }: Pick<BillForm, 'dueDate' | 'remarks'>): Pick<BillExtras, 'dueDate' | 'remarks'> => ({
  ...(dueDate ? { dueDate } : {}), ...(remarks.trim() ? { remarks: remarks.trim() } : {}),
});

/** What the window over an order or a delivery asks for before its bill is made. */
export type BillExtrasForm = { dueDate: string; remarks: string; own: OwnAnswers };
export const noExtras = (): BillExtrasForm => ({ dueDate: '', remarks: '', own: {} });
export const extrasProblems = ({ dueDate }: BillExtrasForm, today: string): FieldErrors => dueProblem(dueDate, today);

const hasDefault = ({ defaultValue }: CompanyField) => defaultValue !== undefined && defaultValue !== null && defaultValue !== '';
/** The company asks for something on every bill that nobody has answered yet: then a bill is not made with one tap. */
export const asksOnEveryBill = (rules: CompanyRules): boolean =>
  isAsked(rules, 'dueDate') || isAsked(rules, 'remarks') || rules.own.some((field) => field.required && field.writable && !hasDefault(field));
