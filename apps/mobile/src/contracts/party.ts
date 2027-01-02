/** Customers and suppliers (hooks/use-customers, lib/customer-choice, hooks/use-suppliers). */
import { amount, list, moment, one, ownFields, text, z, type Answer } from './shape';

const address = { email: z.nullable(text), phone: z.nullable(text), street: z.nullable(text), city: z.nullable(text), state: z.nullable(text), postalCode: z.nullable(text), country: z.nullable(text), taxId: z.nullable(text) };
const ofOne = { customFields: ownFields, updatedAt: moment };

/** A list names the shop of a customer without its id, which stands beside it. */
const customer = z.object({ id: text, customerCode: text, customerName: text, ...address, pan: z.nullable(text), isActive: z.boolean(), shopId: text, shop: z.object({ shopName: text }) });
export const customerList = list('customer.list', '/customers', customer);
export const customerOne = one('customer.one', 'GET', '/customers/:id', z.extend(customer, { ...ofOne, shop: z.object({ id: text, shopName: text }) }));

const supplier = z.object({
  id: text,
  supplierCode: text,
  supplierName: text,
  ...address,
  contactPerson: z.nullable(text),
  vatNumber: z.nullable(text),
  paymentTerms: z.nullable(text),
  rating: amount,
  categories: z.array(text),
  isActive: z.boolean(),
});
export const supplierList = list('supplier.list', '/suppliers', supplier);
export const supplierOne = one('supplier.one', 'GET', '/suppliers/:id', z.extend(supplier, ofOne));

export type CustomerAnswer = Answer<typeof customerOne>;
export type SupplierAnswer = Answer<typeof supplierOne>;
