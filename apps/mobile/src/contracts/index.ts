/** Every contract of the app: what the tests of the server go through. A new one is added here. */
import { bankList, closingList, expenseApprovers, expenseCreate, expenseList, ledgerPage, trialBalance } from './books';
import { commentCreate, commentList } from './comment';
import { lapsing } from './eway-bill';
import { issueCreate, issueList, issueOne, receiptDocument, receiptDocumentCreate, receiptDocumentList } from './goods';
import { invoiceCreate, invoiceList, invoiceOne, invoicePreview } from './invoice';
import { orderCreate, orderList, orderOne, orderPreview } from './order';
import { customerList, customerOne, supplierList, supplierOne } from './party';
import { paidCreate, paidList, paidModes, paidOne, receiptCreate, receiptList, receiptModes, receiptOne } from './payment';
import { invitationList, inviteCreate, personList, personOne, roleList, shopAccess } from './people';
import { barcodeList, barcodeLookup, productList, productOne, storageLocationList } from './product';
import { purchaseOrderCreate, purchaseOrderList, purchaseOrderOne } from './purchase-order';
import { quoteCreate, quoteList, quoteOne, quotePreview } from './quote';
import { quoteRequestList, quoteRequestOne, supplierQuoteList } from './quote-request';
import type { Contract } from './shape';
import { signInList } from './sign-ins';
import { approvalList, approvalOne, dashboard, overview, renewal, saveCheck, settings, shopList } from './start';
import { supplierBillCreate, supplierBillFromReceipt, supplierBillList, supplierBillOne, supplierBillPreview } from './supplier-bill';
import { shiftList, shiftOne, tillPreview, tillProfiles, tillSale, tillSales } from './till';

export const CONTRACTS: readonly Contract[] = [
  invoiceList, invoiceOne, invoiceCreate, invoicePreview,
  tillProfiles, shiftList, shiftOne, tillPreview, tillSale, tillSales,
  receiptList, receiptOne, receiptCreate, receiptModes, paidList, paidOne, paidCreate, paidModes,
  orderList, orderOne, orderCreate, orderPreview,
  quoteList, quoteOne, quoteCreate, quotePreview,
  purchaseOrderList, purchaseOrderOne, purchaseOrderCreate, quoteRequestList, quoteRequestOne, supplierQuoteList,
  supplierBillList, supplierBillOne, supplierBillCreate, supplierBillFromReceipt, supplierBillPreview,
  receiptDocumentList, receiptDocument, receiptDocumentCreate, issueList, issueOne, issueCreate,
  productList, productOne, barcodeLookup, barcodeList, storageLocationList,
  customerList, customerOne, supplierList, supplierOne,
  commentList, commentCreate,
  trialBalance, ledgerPage, bankList, expenseList, expenseCreate, expenseApprovers, closingList, lapsing,
  personList, personOne, roleList, invitationList, inviteCreate, shopAccess, signInList,
  renewal, settings, shopList, dashboard, overview, approvalList, approvalOne, saveCheck,
];
