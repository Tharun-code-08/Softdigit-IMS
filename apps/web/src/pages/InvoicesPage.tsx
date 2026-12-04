import { useState, useMemo } from 'react';
import { useFormDraft } from '@/hooks/use-form-draft';
import { DraftNotice } from '@/components/shared/draft-notice';
import { useNavigate, Link } from 'react-router-dom';
import { Download, Plus } from '@/components/ui/icons';
import { toast } from 'sonner';
import { AppLayout } from '@/components/AppLayout';
import { StatusBadge } from '@/components/StatusBadge';
import { EinvoiceBadge } from '@/components/invoices/EinvoiceBadge';
import { CreatePageLayout, DocumentReferenceSelect, FormRows, PageHeader } from '@/components/shared';
import { DocumentRowActions } from '@/components/shared/DocumentRowActions';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { CustomFieldFilters } from '@/components/shared/custom-field-filters';
import { useCustomFieldFilters } from '@/hooks/use-custom-fields';
import { CustomFieldsSection } from '@/components/shared/custom-fields-section';
import { useCustomFieldForm, withCustomFieldColumns } from '@/hooks/use-custom-fields';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useCustomers, type Customer } from '@/hooks/use-customers';
import { invoiceBuyerName, isWalkInCustomer, WALK_IN_OPTION, walkInProblem } from '@/lib/casual-parties';
import { useCreateInvoice, useInvoices, type Invoice } from '@/hooks/use-invoices';
import { useTableColumns } from '@/hooks/use-table-columns';
import { ColumnPicker } from '@/components/shared/column-picker';
import type { TableColumn } from '@/lib/table-columns';
import { useModuleFields, useModuleUsable } from '@/hooks/use-module-config';
import { useSalesOrders } from '@/hooks/use-sales-orders';
import { useProducts, type Product } from '@/hooks/use-products';
import { InvoiceLinesEditor } from '@/components/invoices/InvoiceLinesEditor';
import { emptyInvoiceLine, invoiceLinesProblem, toInvoiceItems } from '@/lib/invoice-lines';
import { csvDate, csvMoney, exportModuleCsv } from '@/lib/module-csv';
import { formatCustomerOption, formatSalesOrderOption } from '@/lib/document-display';
import { getApiErrorMessage } from '@/lib/api-error';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';
import { usePaymentTerms } from '@/hooks/accounting/use-payment-terms';
import { chosenDimensions } from '@/hooks/accounting/use-dimensions';
import { DocumentDimensionFields } from '@/components/accounting/DocumentDimensionFields';
import { useShops } from '@/hooks/use-shops';
import { PlaceOfSupplySelect } from '@/components/sales/PlaceOfSupplySelect';
import { InvoiceCurrencyFields } from '@/components/fx/ForeignCurrencyFields';
import { GstTreatmentFields, regularTreatment, treatmentPayload, treatmentProblem, type GstTreatment } from '@/components/invoices/GstTreatmentFields';
import { countryCodeFor, isExport, isSez, underLut } from '@/lib/gst-invoice-type';
import { foreignPrefix } from '@/lib/fx-display';
import { defaultPlaceOfSupply, supplyTypeForPlace } from '@/lib/gst-states';
import { fieldLabel, missingFieldsMessage, visibleCsvColumns } from '@/lib/module-field-ui';
import { formatRegionalDate } from '@/lib/format-money';

const FIELD_LABELS: Record<string, string> = { dueDate: 'Due Date', remarks: 'Remarks' };
/** "Walk-in customer" at the top of the customer picker: the buyer's name and mobile number are asked for below. */
const WALK_IN_PICK = { id: WALK_IN_OPTION, customerCode: '', customerName: 'Walk-in customer' } as Customer;
const amount = (v: string | number | null | undefined) => Number(v ?? 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const INVOICE_COLUMNS: TableColumn<Invoice>[] = [
  {
    key: 'invoiceNumber',
    label: 'Invoice',
    locked: true,
    cellClassName: 'whitespace-nowrap',
    cell: (inv) => (
      <>
        <Link to={`/invoices/${inv.id}`} className="font-medium hover:underline" onClick={(e) => e.stopPropagation()}>{inv.invoiceNumber}</Link>
        {inv.kind === 'DEBIT_NOTE' ? <span className="ml-2 rounded-full bg-amber-100 px-2 py-0.5 text-xs text-amber-800 dark:bg-amber-500/15 dark:text-amber-300">Debit note</span> : null}
      </>
    ),
  },
  { key: 'invoiceDate', label: 'Date', cellClassName: 'whitespace-nowrap', cell: (inv) => formatRegionalDate(inv.invoiceDate) },
  {
    key: 'customer',
    label: 'Customer',
    cell: (inv) =>
      inv.walkInName ? (
        <>
          {inv.walkInName}
          <span className="ml-1.5 text-xs text-muted-foreground">walk-in{inv.walkInPhone ? ` · ${inv.walkInPhone}` : ''}</span>
        </>
      ) : (
        inv.customer?.customerName ?? '-'
      ),
  },
  { key: 'status', label: 'Status', cellClassName: 'whitespace-nowrap', cell: (inv) => <StatusBadge status={inv.status} /> },
  { key: 'einvoice', label: 'E-invoice', cell: (inv) => (inv.einvoice ? <EinvoiceBadge status={inv.einvoice.status} irn={inv.einvoice.irn} /> : '—') },
  { key: 'total', label: 'Total', headClassName: 'text-right', cellClassName: 'whitespace-nowrap text-right tabular-nums', cell: (inv) => `${foreignPrefix(inv)}${amount(inv.totalValue)}` },
  { key: 'paid', label: 'Paid', headClassName: 'text-right', cellClassName: 'whitespace-nowrap text-right tabular-nums', cell: (inv) => `${foreignPrefix(inv)}${amount(inv.paidValue)}` },
  { key: 'actions', label: 'Actions', locked: true, headClassName: 'text-right', cell: (inv) => <DocumentRowActions kind="invoice" id={inv.id} /> },
];

const emptyForm = () => ({
  kind: 'INVOICE' as 'INVOICE' | 'DEBIT_NOTE',
  againstInvoiceId: '',
  /** A customer id, or WALK_IN_OPTION for a walk-in buyer. */
  customerId: '',
  /** A walk-in sale: its plant (when there are several), the buyer's name and mobile number. */
  walkInShopId: '',
  walkInName: '',
  walkInPhone: '',
  salesOrderId: '',
  dueDate: '',
  paymentTermsTemplateId: '',
  remarks: '',
  /** A GST state code chosen for the place of supply; '' follows the customer. */
  placeOfSupply: '',
  /** A foreign currency ('' is the base currency) and its rate ('' is the company rate on the invoice date). */
  currency: '',
  exchangeRate: '',
  /** Export, SEZ supply or deemed export, and an export's details (slice 9.3). */
  treatment: regularTreatment() as GstTreatment,
  /** Accounting dimensions (slice 10.1b): { dimensionId: valueId }, put on its income in the books. */
  dimensions: {} as Record<string, string>,
  lines: [emptyInvoiceLine()],
});

function extractProducts(raw: unknown): Product[] {
  if (!raw) return [];
  if (Array.isArray(raw)) return raw as Product[];
  const source = raw as { items?: Product[]; data?: Product[] };
  return source.items ?? source.data ?? [];
}

export function InvoicesPage({ createOnly = false }: { createOnly?: boolean }) {
  const navigate = useNavigate();
  const customFieldFilters = useCustomFieldFilters('invoices');
  const { data: invoices = [], isLoading: invoicesLoading } = useInvoices(customFieldFilters.param);
  const { data: customers = [] } = useCustomers();
  const { data: salesOrders = [] } = useSalesOrders();
  const createInvoice = useCreateInvoice();
  const [form, setForm] = useState(emptyForm);
  // The create page keeps the document type, customer, lines, treatment and remarks as a draft
  // on this device until it is created, so leaving for another section brings them back.
  const draft = useFormDraft(createOnly ? 'invoice' : null, form, setForm);
  const fields = useModuleFields('invoices');
  const customFieldForm = useCustomFieldForm('invoices');
  // The e-invoice column shows once any invoice has one (a GSTIN with e-invoicing on).
  const hasEinvoices = invoices.some((inv) => inv.einvoice);
  const invoiceColumns = useMemo(
    () => withCustomFieldColumns(hasEinvoices ? INVOICE_COLUMNS : INVOICE_COLUMNS.filter((c) => c.key !== 'einvoice'), customFieldForm.fields),
    [customFieldForm.fields, hasEinvoices],
  );
  const columns = useTableColumns('invoices', invoiceColumns);
  const linkedOrder = salesOrders.find((so) => so.id === form.salesOrderId);
  const user = useAuthStore((s) => s.user);
  const { data: shops = [] } = useShops();
  // A walk-in buyer is billed to their plant's walk-in customer (made with the first walk-in sale), which the
  // picker shows once, as "Walk-in customer"; the buyer's name and mobile number go on the invoice.
  const walkIn = form.customerId === WALK_IN_OPTION;
  const pickableCustomers = useMemo(() => customers.filter((c) => !isWalkInCustomer(c)), [customers]);
  const walkInShopId = linkedOrder?.shopId ?? (form.walkInShopId || user?.shopId || shops[0]?.id || '');
  const walkInCustomer = customers.find((c) => isWalkInCustomer(c) && c.shopId === walkInShopId);
  /** The customer record billed (for a walk-in, the plant's walk-in customer once it exists). */
  const billedCustomerId = walkIn ? (walkInCustomer?.id ?? '') : form.customerId;
  const customerShopId = linkedOrder?.shopId ?? (walkIn ? walkInShopId : customers.find((c) => c.id === form.customerId)?.shopId);
  const productsQuery = useProducts({ shopId: customerShopId || undefined, isActive: true, limit: 500, page: 1 });
  const products = extractProducts(productsQuery.data);
  // Payment terms (accounting): an empty list for a company without it, so the picker stays hidden.
  const { data: allTerms = [] } = usePaymentTerms({ quiet: true });
  const terms = allTerms.filter((t) => t.isActive);
  const canOverrideCredit = hasPermission(user, 'accounting:approve');
  const [creditProblem, setCreditProblem] = useState<string | null>(null);
  const [overrideCredit, setOverrideCredit] = useState(false);
  const debitNote = form.kind === 'DEBIT_NOTE';
  // An invoice with its own lines is supplied where chosen, else to the customer; one for a sales order, or a
  // debit note, is supplied where its order or invoice was.
  const invoiceShop = shops.find((s) => s.id === customerShopId);
  const ownLines = !debitNote && !linkedOrder;
  // Service periods (deferred revenue, accounting 6.4a): on an invoice's own lines, in the base currency.
  const accountingOn = useModuleUsable()('accounting');
  const servicePeriods = accountingOn && ownLines && !form.currency;
  // A walk-in buyer is supplied over the counter: at the plant.
  const placeOfSupply = form.placeOfSupply || defaultPlaceOfSupply(walkIn ? null : customers.find((c) => c.id === form.customerId), invoiceShop);
  // A debit note charges on one of this customer's live invoices (not on another debit note).
  const chargeable = invoices.filter((inv) => Boolean(billedCustomerId) && inv.customerId === billedCustomerId && inv.kind !== 'DEBIT_NOTE' && inv.status !== 'VOID' && inv.status !== 'DRAFT');

  const onCreate = async () => {
    if (!form.customerId) {
      toast.error('Select a customer');
      return;
    }
    // A walk-in sale names its buyer (a debit note is to its invoice's buyer).
    const walkInIssue = walkIn && !debitNote ? walkInProblem(form.walkInName, form.walkInPhone) : null;
    if (walkInIssue) {
      toast.error(walkInIssue);
      return;
    }
    const missing = missingFieldsMessage(fields.missing(form), FIELD_LABELS);
    if (missing) {
      toast.error(missing);
      return;
    }
    if (!customFieldForm.validate()) return;
    if (debitNote && !form.againstInvoiceId) {
      toast.error('Choose the invoice the debit note charges on');
      return;
    }
    const linesProblem = form.salesOrderId && !debitNote ? null : invoiceLinesProblem(form.lines);
    if (linesProblem) {
      toast.error(linesProblem);
      return;
    }
    const treatmentIssue = ownLines ? treatmentProblem(form.treatment) : null;
    if (treatmentIssue) {
      toast.error(treatmentIssue);
      return;
    }
    // The invoice belongs to the order's (or customer's) plant, not the user's home plant.
    const shopId = customerShopId;
    try {
      await createInvoice.mutateAsync({
        shopId,
        ...(walkIn
          ? {
              walkIn: true,
              walkInName: (form.walkInName ?? '').trim() || undefined,
              walkInPhone: (form.walkInPhone ?? '').trim() || undefined,
            }
          : { customerId: form.customerId }),
        // A sales order brings its own lines and total; otherwise the lines entered (the server works out GST and total).
        ...(form.salesOrderId && !debitNote ? { salesOrderId: form.salesOrderId } : { items: toInvoiceItems(form.lines) }),
        ...(debitNote ? { kind: 'DEBIT_NOTE' as const, againstInvoiceId: form.againstInvoiceId } : {}),
        ...(ownLines && form.placeOfSupply && !isExport(form.treatment.invoiceType) && !isSez(form.treatment.invoiceType) ? { placeOfSupply: form.placeOfSupply } : {}),
        ...(ownLines ? treatmentPayload(form.treatment) : {}),
        ...(ownLines && !debitNote && form.currency ? { currency: form.currency, ...(Number(form.exchangeRate) > 0 ? { exchangeRate: Number(form.exchangeRate) } : {}) } : {}),
        dueDate: fields.isHidden('dueDate') ? undefined : form.dueDate || undefined,
        remarks: fields.isHidden('remarks') ? undefined : form.remarks || undefined,
        paymentTermsTemplateId: form.paymentTermsTemplateId || undefined,
        dimensions: chosenDimensions(form.dimensions),
        overrideCreditLimit: creditProblem && overrideCredit ? true : undefined,
        ...customFieldForm.payload(),
      });
      toast.success(debitNote ? 'Debit note created' : 'Invoice created');
      setCreditProblem(null);
      setOverrideCredit(false);
      draft.clear();
      if (createOnly) {
        navigate('/invoices');
      } else {
        setForm(emptyForm());
        customFieldForm.reset();
      }
    } catch (err: unknown) {
      if (customFieldForm.showApiErrors(err)) return;
      const message = getApiErrorMessage(err, 'Failed to create invoice');
      // Over the customer's credit limit: say so on the form, where an approver can choose to go over it.
      if (/credit limit/i.test(message)) {
        setCreditProblem(message);
        return;
      }
      toast.error(message);
    }
  };

  const handleExportInvoices = () => {
    const ok = exportModuleCsv('invoices.csv', invoices, visibleCsvColumns([
      { header: 'Invoice Number', value: (invoice) => invoice.invoiceNumber },
      { header: 'Invoice Date', value: (invoice) => csvDate(invoice.invoiceDate) },
      { header: 'Due Date', field: 'dueDate', value: (invoice) => csvDate(invoice.dueDate) },
      { header: 'Customer', value: (invoice) => invoiceBuyerName(invoice) },
      { header: 'Walk-in Mobile', value: (invoice) => invoice.walkInPhone ?? '' },
      { header: 'Sales Order', value: (invoice) => invoice.salesOrder?.soNumber ?? '' },
      { header: 'Status', value: (invoice) => invoice.status },
      { header: 'Total Value', value: (invoice) => csvMoney(invoice.totalValue) },
      { header: 'Paid Value', value: (invoice) => csvMoney(invoice.paidValue) },
      { header: 'Remarks', field: 'remarks', value: (invoice) => invoice.remarks ?? '' },
    ], fields.isHidden));
    if (ok) toast.success('Invoices exported');
    else if (ok === false) toast.error('No invoices to export');
  };

  const createForm = (
    <Card {...draft.bind}>
      {/* The create page already says "Create Invoice" above the card. */}
      {!createOnly && (
        <CardHeader className="p-4 pb-2">
          <CardTitle>Invoice Details</CardTitle>
        </CardHeader>
      )}
      <CardContent className={createOnly ? "space-y-3 p-4" : "space-y-3 p-4 pt-0"}>
        <DraftNotice draft={draft} />
        <div className="flex flex-wrap gap-2" role="group" aria-label="Document">
          {(['INVOICE', 'DEBIT_NOTE'] as const).map((kind) => (
            <Button
              key={kind}
              type="button"
              size="sm"
              variant={form.kind === kind ? 'default' : 'outline'}
              aria-pressed={form.kind === kind}
              onClick={() => setForm((p) => ({ ...p, kind, againstInvoiceId: '', salesOrderId: kind === 'DEBIT_NOTE' ? '' : p.salesOrderId }))}
            >
              {kind === 'INVOICE' ? 'Invoice' : 'Debit note (a further charge on an invoice)'}
            </Button>
          ))}
        </div>
        <FormRows>
          <div className="fr-lg">
            <Label htmlFor="invoice-customer">Customer</Label>
            <DocumentReferenceSelect
              id="invoice-customer"
              items={[WALK_IN_PICK, ...pickableCustomers]}
              value={form.customerId}
              onValueChange={(customerId) =>
                setForm((p) => {
                  // An export's country follows the customer's, when it reads as one.
                  const country = countryCodeFor(customers.find((c) => c.id === customerId)?.country);
                  return { ...p, customerId, placeOfSupply: '', treatment: { ...p.treatment, exportCountry: p.treatment.exportCountry || country } };
                })
              }
              getValue={(customer) => customer.id}
              getLabel={(customer) => formatCustomerOption(customer)}
              placeholder="Select customer"
            />
          </div>
          {debitNote ? (
            <div className="fr-lg">
              <Label htmlFor="debit-note-invoice">Against invoice</Label>
              <select
                id="debit-note-invoice"
                className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
                value={form.againstInvoiceId}
                onChange={(e) => setForm((p) => ({ ...p, againstInvoiceId: e.target.value }))}
              >
                <option value="">{form.customerId ? 'Choose the invoice…' : 'Choose the customer first'}</option>
                {chargeable.map((inv) => (
                  <option key={inv.id} value={inv.id}>
                    {inv.invoiceNumber}{inv.walkInName ? ` · ${inv.walkInName}` : ''} · {Number(inv.totalValue ?? 0).toFixed(2)}
                  </option>
                ))}
              </select>
            </div>
          ) : (
          <div className="fr-lg">
            <Label htmlFor="invoice-sales-order">Sales order (optional)</Label>
            <DocumentReferenceSelect
              id="invoice-sales-order"
              items={salesOrders}
              value={form.salesOrderId}
              onValueChange={(salesOrderId) => {
                // Picking an order fills in its customer; its lines and total come with it. An order for a walk-in
                // customer is a walk-in sale at its plant.
                const so = salesOrders.find((o) => o.id === salesOrderId);
                const forWalkIn = isWalkInCustomer(customers.find((c) => c.id === so?.customerId));
                setForm((p) => ({
                  ...p,
                  salesOrderId,
                  customerId: forWalkIn ? WALK_IN_OPTION : (so?.customerId ?? p.customerId),
                  walkInShopId: forWalkIn ? (so?.shopId ?? p.walkInShopId) : p.walkInShopId,
                }));
              }}
              getValue={(order) => order.id}
              getLabel={(order) => formatSalesOrderOption(order)}
              placeholder="Select sales order"
              noneLabel="No sales order"
            />
          </div>
          )}
          <div className="fr-pair">
            {!fields.isHidden('dueDate') && (
              <div className="fr-sm">
                <Label htmlFor="invoice-due-date">{fieldLabel('Due Date', fields.isRequired('dueDate'))}</Label>
                <Input
                  id="invoice-due-date"
                  type="date"
                  required={fields.isRequired('dueDate')}
                  value={form.dueDate}
                  onChange={(e) => setForm((p) => ({ ...p, dueDate: e.target.value }))}
                />
              </div>
            )}
            {terms.length ? (
              <div className="fr-md">
                <Label htmlFor="invoice-terms">Payment terms</Label>
                <select
                  id="invoice-terms"
                  className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
                  value={form.paymentTermsTemplateId}
                  onChange={(e) => setForm((p) => ({ ...p, paymentTermsTemplateId: e.target.value }))}
                >
                  <option value="">The customer&apos;s usual terms</option>
                  {terms.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
              </div>
            ) : null}
          </div>
        </FormRows>
        {walkIn ? (
          <div data-testid="invoice-walk-in">
          <FormRows>
            {shops.length > 1 && !linkedOrder ? (
              <div className="fr-md">
                <Label htmlFor="invoice-walk-in-plant">Plant</Label>
                <select
                  id="invoice-walk-in-plant"
                  className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
                  value={walkInShopId}
                  onChange={(e) => setForm((p) => ({ ...p, walkInShopId: e.target.value, againstInvoiceId: '', placeOfSupply: '' }))}
                >
                  {shops.map((shop) => (
                    <option key={shop.id} value={shop.id}>
                      {shop.shopName}
                    </option>
                  ))}
                </select>
              </div>
            ) : null}
            {debitNote ? (
              <p className="fr-xl text-sm text-muted-foreground">The debit note is billed to the walk-in buyer named on its invoice.</p>
            ) : (
              <>
                <div className="fr-md">
                  <Label htmlFor="invoice-walk-in-name">{fieldLabel("Customer's name", true)}</Label>
                  <Input
                    id="invoice-walk-in-name"
                    required
                    maxLength={120}
                    autoComplete="off"
                    value={form.walkInName ?? ''}
                    onChange={(e) => setForm((p) => ({ ...p, walkInName: e.target.value }))}
                  />
                </div>
                <div className="fr-sm">
                  <Label htmlFor="invoice-walk-in-phone">Mobile number (optional)</Label>
                  <Input
                    id="invoice-walk-in-phone"
                    type="tel"
                    inputMode="tel"
                    maxLength={20}
                    autoComplete="off"
                    value={form.walkInPhone ?? ''}
                    onChange={(e) => setForm((p) => ({ ...p, walkInPhone: e.target.value }))}
                  />
                </div>
              </>
            )}
          </FormRows>
          </div>
        ) : null}
        <div className="space-y-2">
          {linkedOrder && !debitNote ? (
            <>
            <h3 className="text-sm font-medium leading-none">Lines</h3>
            <p className="rounded-md border border-border bg-muted/30 p-3 text-sm" data-testid="invoice-from-order">
              The invoice takes the sales order&apos;s lines, GST and total
              {linkedOrder.totalValue != null ? ` (${Number(linkedOrder.totalValue).toLocaleString('en-IN', { minimumFractionDigits: 2 })})` : ''}.
            </p>
            </>
          ) : (
            <>
              {ownLines && !debitNote ? (
                <InvoiceCurrencyFields currency={form.currency} rate={form.exchangeRate} onChange={(next) => setForm((p) => ({ ...p, currency: next.currency, exchangeRate: next.rate }))} />
              ) : null}
              {ownLines ? <GstTreatmentFields value={form.treatment} onChange={(treatment) => setForm((p) => ({ ...p, treatment }))} /> : null}
              {ownLines && form.customerId && !isExport(form.treatment.invoiceType) && !isSez(form.treatment.invoiceType) ? (
                <FormRows>
                  <PlaceOfSupplySelect
                    id="invoice-place-of-supply"
                    className="fr-md"
                    value={placeOfSupply}
                    automatic={!form.placeOfSupply}
                    supplyType={supplyTypeForPlace(invoiceShop, placeOfSupply)}
                    onChange={(code) => setForm((p) => ({ ...p, placeOfSupply: code }))}
                  />
                </FormRows>
              ) : null}
              <h3 className="text-sm font-medium leading-none">Lines</h3>
              <InvoiceLinesEditor
                lines={form.lines}
                onChange={(next) => setForm((p) => ({ ...p, lines: typeof next === 'function' ? next(p.lines) : next }))}
                products={products}
                servicePeriods={servicePeriods}
                withoutTax={ownLines && underLut(form.treatment.invoiceType)}
                pricing={form.customerId ? { customerId: billedCustomerId || undefined, shopId: customerShopId || undefined } : undefined}
                units
              />
            </>
          )}
        </div>
        {creditProblem ? (
          <div role="alert" className="space-y-2 rounded-md border border-amber-300/60 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
            <p>{creditProblem}</p>
            {canOverrideCredit ? (
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={overrideCredit} onChange={(e) => setOverrideCredit(e.target.checked)} />
                Go over the credit limit for this invoice
              </label>
            ) : (
              <p>Ask a credit controller (someone with the accounting approve permission), or take a payment first.</p>
            )}
          </div>
        ) : null}
        {!fields.isHidden('remarks') && (
          <FormRows>
          <div className="fr-xl">
            <Label htmlFor="invoice-remarks">{fieldLabel('Remarks', fields.isRequired('remarks'))}</Label>
            <Input
              id="invoice-remarks"
              required={fields.isRequired('remarks')}
              value={form.remarks}
              onChange={(e) => setForm((p) => ({ ...p, remarks: e.target.value }))}
            />
          </div>
          </FormRows>
        )}
        <DocumentDimensionFields idPrefix="invoice" value={form.dimensions ?? {}} onChange={(dimensions) => setForm((p) => ({ ...p, dimensions }))} />
        <div className="w-full text-left">
          <CustomFieldsSection form={customFieldForm} />
        </div>
        <div className="sticky bottom-0 z-10 flex justify-end border-t border-border bg-card/95 py-3 backdrop-blur">
          <Button onClick={onCreate} disabled={createInvoice.isPending}>
            {createInvoice.isPending ? 'Creating…' : debitNote ? 'Create Debit Note' : 'Create Invoice'}
          </Button>
        </div>
      </CardContent>
    </Card>
  );

  if (createOnly) {
    return (
      <AppLayout active="Invoices">
        <CreatePageLayout
          title="Create invoice"
          description="Manual and sales-order-based customer invoicing."
          backTo="/invoices"
        >
          {createForm}
        </CreatePageLayout>
      </AppLayout>
    );
  }

  return (
    <AppLayout active="Invoices">
      <div className="space-y-6">
        <PageHeader title="Invoices" description="Manual and sales-order-based customer invoicing.">
          <Button variant="outline" onClick={handleExportInvoices}>
            <Download className="mr-2 h-4 w-4" />
            Export CSV
          </Button>
          <Button variant="outline" onClick={() => navigate('/credit-notes')}>
            Credit notes
          </Button>
          <Button onClick={() => navigate('/invoices/new')}>
            <Plus className="mr-2 h-4 w-4" />
            Create Invoice
          </Button>
        </PageHeader>

        <Card>
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 space-y-0">
            <CardTitle>Invoices</CardTitle>
            <div className="flex flex-wrap items-center gap-2">
              <ColumnPicker columns={columns} tableLabel="invoice" />
              <CustomFieldFilters fields={customFieldFilters.fields} values={customFieldFilters.values} onChange={customFieldFilters.change} />
            </div>
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  {columns.visible.map((c) => <TableHead key={c.key} className={c.headClassName}>{c.label}</TableHead>)}
                </TableRow>
              </TableHeader>
              <TableBody>
                {invoices.length === 0 ? <TableRow><TableCell colSpan={columns.visible.length} className="py-8 text-center text-muted-foreground">{invoicesLoading ? 'Loading invoices…' : customFieldFilters.param ? 'No invoices match these filters.' : 'No invoices yet. Use Create Invoice to bill a customer, from a sales order or with its own lines.'}</TableCell></TableRow> : invoices.map((inv) => (
                  <TableRow key={inv.id}>
                    {columns.visible.map((c) => <TableCell key={c.key} className={c.cellClassName}>{c.cell(inv)}</TableCell>)}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      </div>
    </AppLayout>
  );
}
