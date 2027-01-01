import { useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import { createPortal } from 'react-dom';
import { Link, useNavigate } from 'react-router-dom';
import { useProducts, type Product } from '@/hooks/use-products';
import { useCustomers } from '@/hooks/use-customers';
import { GUEST_HOUSE_SALE_TYPES, guestHouseBuyerName, isWalkInCustomer, phoneProblem, saleTypeOf, saleTypeOption, TOKEN_CUSTOMER, WALK_IN_OPTION, walkInProblem } from '@/lib/casual-parties';
import { rateText } from '@/lib/format-money';
import { GUEST_HOUSE_TEMPLATE, useBusinessTemplate } from '@/hooks/use-business-template';
import { slotSummary, type ParcelSlot } from '@/lib/parcel-timings';
import { ParcelTimingField } from '@/components/pos/ParcelTimingField';
import { CanteenMenu } from '@/components/pos/CanteenMenu';
import { menuLineName, type MenuItem } from '@/lib/canteen-menu';
import { useAuthStore } from '@/store/authStore';
import { api } from '@/api/client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { toast } from 'sonner';
import { AppLayout } from '@/components/AppLayout';
import { PageHeader } from '@/components/shared/page-header';
import { FreeOffers } from '@/components/pricing/SuggestedPrice';
import { useSuggestedPrices } from '@/hooks/use-suggested-prices';
import { freeOffers, lineRate, suggestionRequest } from '@/lib/line-suggestions';
import { computeOrderGstTotals, computeSalesLineGst, productGstRateToLinePercents, VALID_GST_SLABS } from '@/lib/sales-order-gst';
import { isServiceLinePlaceholder } from '@/lib/po-service-line';
import { paymentMethodLabel } from '@/components/payments/PaymentMethodField';
import { STANDARD_POS_METHODS, usePosProfiles } from '@/hooks/use-pos-profiles';
import { hasAnyPermission, hasPermission } from '@/lib/permissions';
import { printReceipt, type Receipt } from '@/lib/pos-receipt';
import { ShiftPanel } from '@/components/pos/ShiftPanel';
import { useOpenShifts } from '@/hooks/use-pos-shifts';
import { VariantGridDialog, type VariantPick } from '@/components/products/VariantGridDialog';
import { SerialPicker } from '@/components/serials/SerialPicker';
import { useModuleUsable } from '@/hooks/use-module-config';
import { usePricesIncludeTax } from '@/hooks/use-tax-pricing';
import { ArrowLeft, Minus, Plus, Trash2, GripVertical } from '@/components/ui/icons';
import { cn } from '@/lib/cn';
import { useMediaQuery } from '@/hooks/use-media-query';

/** `isFree`: units a pricing rule gives (B2.1c-2), sold at no charge. */
/** `uom`/`uomFactor` (B3.1c-3): the unit the line is sold in (a box of 12), when not the product's stock unit. */
/**
 * A service line (fitting, repair, labour) has no product and no stock: everything on it is typed at the till
 * (kept as typed, so a field can be blank while it is edited) and sold as entered.
 */
type ServiceDraft = { description: string; quantity: string; uom: string; unitPrice: string; gstRate: string; discount: string; hsnCode: string };
/** A product line has `product`; a service line has `service` and its own `key`. */
/** `menu`: a line from the canteen menu (its name is the menu item's, not typed). */
type CartLine = { product?: Product; service?: ServiceDraft; key?: string; menu?: boolean; quantity: number; discountAmount: number; isFree?: boolean; uom?: string; uomFactor?: number; serialNumbers?: string[] };

const toNumber = (value: string) => {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
};
const qtyText = (value: number) => new Intl.NumberFormat('en-IN', { maximumFractionDigits: 3 }).format(value);
const lineName = (line: CartLine) => (line.service ? line.service.description.trim() || 'Service' : line.product!.description);
const lineRateOf = (line: CartLine) => (line.service ? toNumber(line.service.gstRate) : Number(line.product!.effectiveGstRate ?? line.product!.gstRate ?? 0));

/** What a service line still needs before it can be sold, or null. */
function serviceProblem(service: ServiceDraft): string | null {
  if (!service.description.trim()) return 'Describe the service';
  if (!(toNumber(service.quantity) > 0)) return 'Enter a quantity above 0';
  if (service.unitPrice.trim() === '' || toNumber(service.unitPrice) < 0) return 'Enter the price';
  if (toNumber(service.discount) < 0 || toNumber(service.discount) > toNumber(service.quantity) * toNumber(service.unitPrice)) return 'The discount is more than the line';
  return null;
}

/** Stock left after what is in the cart: red when none is left, amber at or below the shop's minimum. */
function StockLeft({ left, min, uom, testId }: { left: number; min: number; uom: string; testId: string }) {
  const unit = uom ? ` ${uom}` : '';
  const tone = left <= 0 ? 'text-destructive' : min > 0 && left <= min ? 'text-amber-700 dark:text-amber-400' : 'text-muted-foreground';
  return <span className={`whitespace-nowrap text-xs font-medium ${tone}`} data-testid={testId}>{left < 0 ? `${qtyText(-left)}${unit} more than in stock` : left === 0 ? 'No stock left' : `${qtyText(left)}${unit} left`}</span>;
}

/** Products per "page" of the till's grid; the API returns at most 500 at once (search finds the rest). */
const POS_PAGE_SIZE = 30;
const POS_MAX_SHOWN = 500;

/** A phone-sized screen (no keyboard pops up for a search box that is focused on its own there). */
const phoneScreen = () => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(max-width: 639px)').matches;

function money(value: number) {
  return new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 }).format(value);
}

export function PosPage({ catalogue }: { catalogue?: 'menu' | 'products' } = {}) {
  const navigate = useNavigate();
  const user = useAuthStore((state) => state.user);
  // The Guest house template sells from the canteen menu, asks for a parcel timing and leaves the buyer's name optional;
  // every other company keeps the product list and the standard walk-in rules. Nothing is listed until that is known.
  const businessTemplate = useBusinessTemplate();
  const guestHouse = businessTemplate.template === GUEST_HOUSE_TEMPLATE;
  const mode: 'menu' | 'products' | null = catalogue ?? (businessTemplate.isLoading ? null : guestHouse ? 'menu' : 'products');
  const [search, setSearch] = useState('');
  const [cart, setCart] = useState<CartLine[]>([]);
  /** Editing the bill: when on, the lines show drag handles and drop to reorder (the receipt prints in this order). */
  const [arranging, setArranging] = useState(false);
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [customerId, setCustomerId] = useState(WALK_IN_OPTION);
  // A walk-in sale's buyer: their name (asked for, optional on the Guest house template) and mobile number (optional), printed on the bill.
  const [walkInName, setWalkInName] = useState('');
  const [walkInPhone, setWalkInPhone] = useState('');
  // Guest house: a sale by type (Executive, Stoppage, Other) is a walk-in sale that says so on its bill.
  const saleType = saleTypeOf(customerId);
  const walkIn = customerId === WALK_IN_OPTION || saleType !== null;
  // The parcel timing the sale is for: follows the clock unless the cashier picks one (manualSlotId).
  const [manualSlotId, setManualSlotId] = useState<string | null>(null);
  const [parcelSlot, setParcelSlot] = useState<ParcelSlot | null>(null);
  const [paymentMethod, setPaymentMethod] = useState('CASH');
  const [tendered, setTendered] = useState('');
  const [busy, setBusy] = useState(false);
  // Cart lines ticked for removal, by line key.
  const [selected, setSelected] = useState<Set<string>>(new Set());
  // B3.2b: a template stands for its variants (its grid picks them); a search finds variants too.
  // The till lists only products with stock on hand, a page at a time ("Show more" adds the next page).
  const [shown, setShown] = useState(POS_PAGE_SIZE);
  useEffect(() => { setShown(POS_PAGE_SIZE); }, [search]);
  const products = useProducts({ search: search || undefined, shopId: user?.shopId ?? undefined, isActive: true, limit: shown, hideVariants: !search, stockStatus: 'available' }, { keepPrevious: true, enabled: mode === 'products' });
  const listed = products.data?.items?.filter((product) => !isServiceLinePlaceholder(product)) ?? [];
  const totalListed = products.data?.meta?.total ?? listed.length;
  const [gridFor, setGridFor] = useState<Product | null>(null);
  // Somebody who sells with pos:sell alone bills walk-in guests: customers and past bills stay closed to them.
  const seesSales = hasPermission(user, 'shop:read');
  const customers = useCustomers('', { fetchAll: true, enabled: seesSales });
  // The shop's walk-in customer record is the "Walk-in customer" choice, not listed again by name.
  const namedCustomers = customers.data.filter((customer) => !isWalkInCustomer(customer));

  // B4a: the till's profile: its price list, payment methods, default customer and receipt format. The
  // choice is remembered on this device, per shop.
  const shopId = user?.shopId ?? '';
  // Menu items in the cart are at the prices of the branch they were tapped in: on another branch they are tapped again.
  const cartShop = useRef(shopId);
  useEffect(() => {
    if (cartShop.current === shopId) return;
    cartShop.current = shopId;
    if (!cart.some((line) => line.menu)) return;
    setCart((items) => items.filter((line) => !line.menu));
    toast.info('Branch changed: menu items were taken out of the cart. Add them again at this branch’s prices.');
  }, [shopId, cart]);
  // B3.7b: a serialised product's serials go with its line (serials module).
  const serialsOn = useModuleUsable()('serials');
  const profiles = (usePosProfiles(shopId || undefined).data ?? []).filter((p) => p.isActive);
  const storeKey = `pos.profile.${shopId}`;
  const [profileId, setProfileId] = useState<string>(() => {
    try {
      return localStorage.getItem(storeKey) ?? '';
    } catch {
      return '';
    }
  });
  const profile = profiles.find((p) => p.id === profileId) ?? profiles.find((p) => p.isDefault) ?? profiles[0] ?? null;
  const methods = profile?.paymentMethods.length ? profile.paymentMethods : STANDARD_POS_METHODS;
  // A new till (only then, so a refetch never resets a sale in progress): its default customer and first method.
  const [appliedProfile, setAppliedProfile] = useState<string | null>(null);
  useEffect(() => {
    const id = profile?.id ?? '';
    if (id === appliedProfile) return;
    setAppliedProfile(id);
    // A till whose default customer is the walk-in customer starts on "Walk-in customer".
    setCustomerId(seesSales && profile?.defaultCustomerId && !isWalkInCustomer(profile.defaultCustomer) ? profile.defaultCustomerId : WALK_IN_OPTION);
    setPaymentMethod(methods[0]);
  }, [profile, appliedProfile, methods, seesSales]);
  const pickProfile = (id: string) => {
    setProfileId(id);
    try {
      localStorage.setItem(storeKey, id);
    } catch {
      /* a private window keeps it for this visit only */
    }
  };
  const [lastReceipt, setLastReceipt] = useState<Receipt | null>(null);
  // B4b: the till's open shift (its running totals), and whether the till needs one to sell.
  const openShifts = useOpenShifts(shopId || undefined);
  const shift = (openShifts.data ?? []).find((s) => (s.posProfileId ?? null) === (profile?.id ?? null)) ?? null;
  const needsShift = !!profile?.requiresShift && !shift;

  // B2.1c-2: with pricing on, each line sells at the price the lists and rules suggest (the server charges the same).
  const drafts = useMemo(() => cart.map((line) => ({ productId: line.product?.id ?? '', quantity: String(line.quantity), unitPrice: '', isFree: line.isFree, uom: line.uom, uomFactor: line.uomFactor })), [cart]);
  const request = useMemo(() => suggestionRequest(drafts), [drafts]);
  const { active: pricingOn, suggestions } = useSuggestedPrices(
    { customerId: walkIn ? undefined : customerId, shopId: user?.shopId ?? undefined, priceListId: profile?.priceListId ?? undefined },
    request,
  );
  // In the line's unit: the lists' rate for it (a box), else the piece rate times the pieces in it.
  const factorOf = (line: CartLine) => (line.uomFactor && line.uomFactor > 0 ? line.uomFactor : 1);
  // MRP pricing: the shelf price includes GST (the company's basis, as the server bills it).
  const pricesIncludeTax = usePricesIncludeTax();
  // A guest house keeps four decimals of a price, others two.
  const priceParts = guestHouse ? 10_000 : 100;
  const priceOf = (line: CartLine, index: number) => {
    if (line.isFree) return 0;
    if (line.service) return Math.round(toNumber(line.service.unitPrice) * priceParts) / priceParts;
    const s = suggestions.get(String(index));
    return s ? lineRate(drafts[index], s) : Math.round(Number(line.product!.sellingPrice) * factorOf(line) * 100) / 100;
  };
  const offers = pricingOn ? freeOffers(drafts, suggestions) : [];
  // GST on top of the price, worked out as the server does (pos.service): the product's effective rate (its HSN
  // code's, else its own) and cess. CGST + SGST or IGST come to the same total, so the counter split is used.
  const lineTax = cart.map((line, index) => {
    const gst = productGstRateToLinePercents(lineRateOf(line), 'INTRA_STATE');
    return computeSalesLineGst({
      quantity: line.quantity,
      unitPrice: priceOf(line, index),
      discountAmount: line.service ? toNumber(line.service.discount) : line.discountAmount,
      cgstPercent: gst.cgstPercent,
      sgstPercent: gst.sgstPercent,
      igstPercent: 0,
      cessRate: Number(line.product?.effectiveCessRate ?? 0),
      // Cess per unit is per stock unit: a box of 12 pays it 12 times.
      cessPerUnit: Number(line.product?.effectiveCessPerUnit ?? 0) * factorOf(line),
      supplyType: 'INTRA_STATE',
      // MRP pricing (as the server bills it): the shelf price includes the GST.
      pricesIncludeTax,
    });
  });
  const totals = computeOrderGstTotals(lineTax);
  const total = totals.grandTotal;
  // Cash handed over: blank means exactly the total. More than the total is given back as change.
  const received = tendered.trim() === '' ? total : Number(tendered);
  const changeDue = Number.isFinite(received) ? Math.round((received - total) * 100) / 100 : 0;
  const shortBy = changeDue < -0.005 ? -changeDue : 0;

  function add(product: Product, quantity = 1) {
    setCart((items) => {
      const current = items.find((item) => item.product?.id === product.id && !item.isFree);
      if (current) return items.map((item) => item === current ? { ...item, quantity: item.quantity + quantity } : item);
      return [...items, { product, quantity, discountAmount: 0 }];
    });
  }

  // B3.2b: variants picked from a template's grid. A variant has its template's tax and unit (the generator
  // copies them), with its own code, name and price.
  function addVariants(template: Product, picks: VariantPick[]) {
    for (const { variant, quantity } of picks) {
      add({ ...template, id: variant.id, productCode: variant.productCode, description: variant.description, sellingPrice: Number(variant.sellingPrice), isTemplate: undefined, templateId: template.id }, quantity);
    }
  }

  // Stock left in this shop after what is already in the cart (in stock units: a box of 12 takes 12).
  const stockLeft = (product: Product) => {
    const onHand = product.availableStock ?? product.currentStock;
    if (onHand == null || product.isTemplate) return null;
    const inCart = cart.reduce((sum, line) => (line.product?.id === product.id ? sum + line.quantity * factorOf(line) : sum), 0);
    return Math.round((Number(onHand) - inCart) * 10_000) / 10_000;
  };
  const minStock = (product: Product) => Number(product.plants?.find((plant) => plant.shopId === shopId)?.minStockLevel ?? 0);

  // Service lines: typed at the till, each with its own key.
  const serviceSeq = useRef(0);
  function addService(description = '') {
    serviceSeq.current += 1;
    const key = `service:${serviceSeq.current}`;
    // The Guest house template sells without GST, so its typed items start at 0%.
    setCart((items) => [...items, { key, service: { description, quantity: '1', uom: 'NOS', unitPrice: '', gstRate: guestHouse ? '0' : '18', discount: '', hsnCode: '' }, quantity: 1, discountAmount: 0 }]);
  }
  /** A canteen menu item: a line at its executive price, no GST and no stock; tapping it again adds one more. */
  function addMenuItem(item: MenuItem) {
    const description = menuLineName(item);
    const unitPrice = rateText(item.price);
    setCart((items) => {
      const same = items.find((line) => line.service && line.service.description === description && line.service.unitPrice === unitPrice && line.service.gstRate === '0');
      if (same?.service) {
        const quantity = String(toNumber(same.service.quantity) + 1);
        return items.map((line) => (line === same ? { ...line, service: { ...same.service!, quantity }, quantity: toNumber(quantity) } : line));
      }
      serviceSeq.current += 1;
      return [...items, { key: `service:${serviceSeq.current}`, menu: true, service: { description, quantity: '1', uom: 'NOS', unitPrice, gstRate: '0', discount: '', hsnCode: '' }, quantity: 1, discountAmount: 0 }];
    });
  }
  function editService(target: CartLine, patch: Partial<ServiceDraft>) {
    setCart((items) => items.map((item) => {
      if (item.key !== target.key || !item.service) return item;
      const service = { ...item.service, ...patch };
      return { ...item, service, quantity: toNumber(service.quantity) };
    }));
  }

  /** One more or one less of a typed or menu line; one less of the last one takes it out of the cart. */
  function stepService(target: CartLine, by: number) {
    const next = Math.round((toNumber(target.service!.quantity) + by) * 10_000) / 10_000;
    if (next <= 0) removeLines(new Set([lineKey(target)]));
    else editService(target, { quantity: String(next) });
  }
  // How many of each menu item are in the cart, by its line name (shown on the menu's tiles).
  const menuCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const line of cart) if (line.menu && line.service) counts.set(line.service.description, (counts.get(line.service.description) ?? 0) + toNumber(line.service.quantity));
    return counts;
  }, [cart]);
  const cartRef = useRef<HTMLDivElement>(null);
  // Whether the cart is on screen (the phone's cart bar is hidden then; it only leads to the cart).
  const [cartInView, setCartInView] = useState(false);
  const cartShown = cart.length > 0;
  // Phones get the food-app ordering layout: item rows with ADD steppers and a floating cart bar.
  const isPhone = useMediaQuery('(max-width: 767px)');
  const cartBarOn = guestHouse || isPhone;
  // Phones: the cart opens as its own full-screen window from the cart bar instead of sitting under the menu.
  const [cartOpen, setCartOpen] = useState(false);
  useEffect(() => { if (!isPhone) setCartOpen(false); }, [isPhone]);
  useEffect(() => {
    if (!cartOpen) return undefined;
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') setCartOpen(false); };
    document.addEventListener('keydown', onKey);
    return () => { document.body.style.overflow = previous; document.removeEventListener('keydown', onKey); };
  }, [cartOpen]);
  useEffect(() => {
    const node = cartRef.current;
    if (!cartBarOn || !cartShown || !node || typeof IntersectionObserver === 'undefined') return undefined;
    const observer = new IntersectionObserver(([entry]) => setCartInView(entry.isIntersecting), { threshold: 0.2 });
    observer.observe(node);
    return () => observer.disconnect();
  }, [cartBarOn, cartShown]);
  const itemCount = cart.reduce((sum, line) => sum + line.quantity, 0);

  const lineKey = (line: CartLine) => line.key ?? `${line.product!.id}${line.isFree ? ':free' : ''}`;
  function toggleSelected(line: CartLine) {
    setSelected((current) => {
      const next = new Set(current);
      const key = lineKey(line);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }
  function removeLines(keys: Set<string>) {
    setCart((items) => items.filter((item) => !keys.has(lineKey(item))));
    setSelected(new Set());
  }

  /** Drag-and-rearrange: move one line to another position in the bill. */
  function reorderCart(from: number, to: number) {
    if (from === to) return;
    setCart((items) => {
      if (from < 0 || to < 0 || from >= items.length || to >= items.length) return items;
      const next = [...items];
      const [moved] = next.splice(from, 1);
      next.splice(to, 0, moved);
      return next;
    });
  }

  /** The drag handle's row props: drag from the handle, drop anywhere on a line. */
  const cartDragProps = (index: number) => ({
    onDragOver: (event: DragEvent) => {
      if (arranging && dragIndex !== null && dragIndex !== index) event.preventDefault();
    },
    onDrop: (event: DragEvent) => {
      event.preventDefault();
      const from = dragIndex;
      setDragIndex(null);
      if (arranging && from !== null) reorderCart(from, index);
    },
  });

  const cartHandle = (index: number, name: string) => (
    <button
      type="button"
      draggable
      onDragStart={(event) => { event.dataTransfer.effectAllowed = 'move'; setDragIndex(index); }}
      onDragEnd={() => setDragIndex(null)}
      className="shrink-0 cursor-grab touch-none rounded p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground active:cursor-grabbing"
      aria-label={`Reorder ${name}: drag to move`}
      title="Drag to move this item"
    >
      <GripVertical className="h-4 w-4" />
    </button>
  );
  const selectedCount = cart.filter((line) => selected.has(lineKey(line))).length;
  const allSelected = cart.length > 0 && selectedCount === cart.length;

  function update(target: CartLine, quantity: number) {
    if (quantity <= 0) setCart((items) => items.filter((item) => item !== target));
    else setCart((items) => items.map((item) => item === target ? { ...item, quantity } : item));
  }

  function addFree(productId: string, quantity: number) {
    const product = cart.find((line) => line.product?.id === productId)?.product;
    if (!product) return;
    setCart((items) => {
      const current = items.find((item) => item.product?.id === productId && item.isFree);
      if (current) return items.map((item) => item === current ? { ...item, quantity: item.quantity + quantity } : item);
      return [...items, { product, quantity, discountAmount: 0, isFree: true }];
    });
  }

  async function complete() {
    if (!cart.length) return toast.error('Add at least one product');
    const unfinished = cart.find((line) => line.service && serviceProblem(line.service));
    if (unfinished?.service) return toast.error(`Service line: ${serviceProblem(unfinished.service)}`);
    const paid = received;
    if (!Number.isFinite(paid) || paid < 0) return toast.error('Enter the amount received');
    if (shortBy > 0) return toast.error(`The amount received is ${money(shortBy)} short of ${money(total)}`);
    const walkInIssue = walkIn ? (guestHouse ? phoneProblem(walkInPhone, "customer's mobile number") : walkInProblem(walkInName, walkInPhone)) : null;
    if (walkInIssue) return toast.error(walkInIssue);
    const buyerName = guestHouse ? guestHouseBuyerName(saleType, walkInName).slice(0, 120) : walkInName.trim();
    const change = Math.max(0, changeDue);
    setBusy(true);
    try {
      const res = await api.post('/pos/sales', {
        shopId: user?.shopId ?? undefined,
        ...(profile ? { posProfileId: profile.id } : {}),
        // A walk-in sale is to the shop's walk-in customer even on a till with another default customer.
        ...(walkIn ? { walkIn: true, ...(buyerName ? { walkInName: buyerName } : {}), ...(walkInPhone.trim() ? { walkInPhone: walkInPhone.trim() } : {}) } : { customerId }),
        ...(parcelSlot ? { remarks: `POS sale · ${slotSummary(parcelSlot)}` } : {}),
        lines: cart.map((line) => line.service ? {
          service: { description: line.service.description.trim(), unitPrice: toNumber(line.service.unitPrice), gstRate: toNumber(line.service.gstRate), uom: line.service.uom.trim() || 'NOS', ...(line.service.hsnCode.trim() ? { hsnCode: line.service.hsnCode.trim() } : {}) },
          quantity: line.quantity,
          discountAmount: toNumber(line.service.discount),
        } : ({ productId: line.product!.id, quantity: line.quantity, ...(factorOf(line) !== 1 && line.uom ? { uom: line.uom } : {}), ...(line.isFree ? { isFree: true } : { discountAmount: line.discountAmount }), ...(serialsOn && line.product!.isSerialised ? { serialNumbers: line.serialNumbers ?? [] } : {}) })),
        payments: [{ method: paymentMethod, amount: total }],
        amountReceived: paid,
        idempotencyKey: crypto.randomUUID(),
      });
      const body = res.data?.data ?? res.data;
      const invoice = body?.invoice;
      const seller = body?.seller ?? null;
      // Apps plan S14: the toast opens the invoice the sale issued.
      toast.success(`Sale completed${invoice?.invoiceNumber ? ` · ${invoice.invoiceNumber}` : ''}`, invoice?.id && seesSales ? { action: { label: 'View invoice', onClick: () => navigate(`/invoices/${invoice.id}`) } } : undefined);
      // B4a: the receipt, as sold (printed in the till's format), laid out as a tax invoice.
      const buyer = walkIn ? null : customers.data.find((c) => c.id === customerId) ?? null;
      setLastReceipt({
        shopName: profile?.shop?.shopName ?? 'Receipt',
        invoiceNumber: invoice?.invoiceNumber ?? '',
        date: new Date().toLocaleString('en-IN'),
        customerName: walkIn ? (invoice?.walkInName ?? buyerName) || null : (buyer?.customerName ?? null),
        buyer: walkIn
          ? (invoice?.walkInName ?? buyerName) || (invoice?.walkInPhone ?? walkInPhone.trim())
            ? { name: (invoice?.walkInName ?? buyerName) || 'Walk-in customer', phone: invoice?.walkInPhone ?? (walkInPhone.trim() || null) }
            : null
          : buyer
          ? {
              name: buyer.customerName,
              address: [buyer.street, buyer.city, buyer.state, buyer.postalCode].filter((part) => part?.trim()).join(', ') || null,
              phone: buyer.phone ?? null,
              gstin: buyer.taxId ?? null,
            }
          : null,
        seller,
        orderNumber: invoice?.salesOrder?.soNumber ?? null,
        timing: parcelSlot ? slotSummary(parcelSlot) : null,
        taxType: Number(invoice?.totalIgst ?? 0) > 0 ? 'IGST' : 'CGST+SGST',
        lines: cart.map((line, index) => ({
          description: line.service ? lineName(line) : factorOf(line) !== 1 && line.uom ? `${line.product!.description} (${line.uom})` : line.product!.description,
          hsn: line.service ? line.service.hsnCode.trim() || null : line.product!.hsnCode ?? null,
          quantity: line.quantity,
          rate: priceOf(line, index),
          discount: line.service ? toNumber(line.service.discount) : line.discountAmount,
          amount: lineTax[index].taxable,
          taxRate: lineRateOf(line),
          taxAmount: lineTax[index].taxAmount,
          total: lineTax[index].lineTotal,
          free: line.isFree,
        })),
        amountReceived: paid,
        change,
        beforeTax: totals.subtotalBeforeTax,
        tax: totals.totalTax,
        total,
        method: paymentMethodLabel(paymentMethod),
        footer: profile?.receiptFooter ?? null,
        format: profile?.receiptFormat ?? 'THERMAL_80',
      });
      if (change > 0) toast.info(`Give back ${money(change)} in change`);
      setCart([]); setTendered(''); setSelected(new Set()); setWalkInName(''); setWalkInPhone(''); setManualSlotId(null);
      // The next sale starts on the token customer again, not on this one's type.
      if (saleType) setCustomerId(WALK_IN_OPTION);
      if (shift) void openShifts.refetch();
    } catch (error: any) {
      toast.error(error?.response?.data?.message ?? 'Could not complete the sale');
    } finally { setBusy(false); }
  }

  const productStock = (product: Product, testId: string) => {
    const left = stockLeft(product);
    return left == null ? null : <StockLeft left={left} min={minStock(product)} uom={product.uom ?? ''} testId={testId} />;
  };

  /**
   * The Guest house till's cart line: the item, its quantity (− / +) and its price, on one line. No unit, GST,
   * discount or HSN: the menu sells by the piece at its executive price with no GST.
   */
  const renderCompactLine = (line: CartLine, index: number, dropProps: Record<string, unknown> = {}) => {
    const service = line.service!;
    const name = lineName(line);
    const stepButton = 'flex h-9 w-8 items-center justify-center text-muted-foreground transition hover:bg-accent hover:text-foreground';
    return <div key={line.key} className={cn('flex items-center gap-1.5 border-b py-2 last:border-b-0', dragIndex === index && 'opacity-40')} data-testid="pos-service-line" {...dropProps}>
      {arranging ? cartHandle(index, name) : null}
      {line.menu
        ? <p className="min-w-0 flex-1 break-words text-sm font-medium leading-snug" title={name}>{name}</p>
        : <Input aria-label="Service description" placeholder="Item name" className="h-9 min-w-0 flex-1 px-2" maxLength={300} value={service.description} autoFocus={!service.description} onChange={(event) => editService(line, { description: event.target.value })} />}
      <div className="flex shrink-0 items-center overflow-hidden rounded-md border">
        <button type="button" className={stepButton} aria-label={`One less ${name}`} onClick={() => stepService(line, -1)}><Minus className="h-3.5 w-3.5" /></button>
        <input aria-label={`Quantity for ${name}`} className={cn('h-9 border-x bg-transparent text-center text-sm tabular-nums outline-none [appearance:textfield] focus:bg-accent [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none', service.quantity.length > 3 ? 'w-14' : 'w-9')} type="number" min="0" step="any" inputMode="decimal" value={service.quantity} onChange={(event) => editService(line, { quantity: event.target.value })} />
        <button type="button" className={stepButton} aria-label={`One more ${name}`} onClick={() => stepService(line, 1)}><Plus className="h-3.5 w-3.5" /></button>
      </div>
      <div className="relative w-[4.75rem] shrink-0">
        <span className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-xs text-muted-foreground">₹</span>
        <Input aria-label={`Price for ${name}`} className="h-9 pl-5 pr-2 text-right tabular-nums" type="number" min="0" step="any" inputMode="decimal" placeholder="0.00" value={service.unitPrice} onChange={(event) => editService(line, { unitPrice: event.target.value })} />
      </div>
      <Button type="button" variant="ghost" size="icon" className="h-9 w-7 shrink-0 text-muted-foreground hover:text-destructive" aria-label={`Remove ${name}`} onClick={() => removeLines(new Set([lineKey(line)]))}><Trash2 className="h-4 w-4" /></Button>
    </div>;
  };

  const renderService = (line: CartLine, index: number, dropProps: Record<string, unknown> = {}) => {
    if (guestHouse) return renderCompactLine(line, index, dropProps);
    const service = line.service!;
    const name = lineName(line);
    const label = 'space-y-1 text-[11px] font-medium text-muted-foreground';
    const numberField = 'h-9 px-2 tabular-nums';
    return <div key={line.key} className={cn('space-y-2 border-b pb-3', dragIndex === index && 'opacity-40')} data-testid="pos-service-line" {...dropProps}>
      <div className="flex items-start gap-2">
        {arranging ? cartHandle(index, name) : null}
        <input type="checkbox" className="mt-2.5 h-4 w-4 shrink-0 accent-primary" aria-label={`Select ${name}`} checked={selected.has(lineKey(line))} onChange={() => toggleSelected(line)} />
        <div className="min-w-0 flex-1 space-y-2">
          <div className="flex items-center gap-2">
            <span className="shrink-0 rounded bg-primary/10 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-primary">Service</span>
            <Input aria-label="Service description" placeholder="What is it? e.g. Fitting charges" className="h-9" maxLength={300} value={service.description} autoFocus={!service.description} onChange={(event) => editService(line, { description: event.target.value })} />
          </div>
          <div className="grid grid-cols-3 gap-2">
            <div className={label}><span>Qty</span><div className="flex items-center overflow-hidden rounded-md border"><button type="button" className="flex h-9 w-8 shrink-0 items-center justify-center text-muted-foreground transition hover:bg-accent hover:text-foreground" aria-label={`One less ${name}`} onClick={() => stepService(line, -1)}><Minus className="h-3.5 w-3.5" /></button><input aria-label={`Quantity for ${name}`} className="h-9 w-full min-w-0 border-x bg-transparent text-center text-sm tabular-nums outline-none [appearance:textfield] focus:bg-accent [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none" type="number" min="0" step="any" inputMode="decimal" value={service.quantity} onChange={(event) => editService(line, { quantity: event.target.value })} /><button type="button" className="flex h-9 w-8 shrink-0 items-center justify-center text-muted-foreground transition hover:bg-accent hover:text-foreground" aria-label={`One more ${name}`} onClick={() => stepService(line, 1)}><Plus className="h-3.5 w-3.5" /></button></div></div>
            <label className={label}>Unit<Input aria-label={`Unit for ${name}`} className="h-9 px-2 uppercase" maxLength={20} value={service.uom} onChange={(event) => editService(line, { uom: event.target.value })} /></label>
            <label className={label}>Price<Input aria-label={`Price for ${name}`} className={numberField} type="number" min="0" step="0.01" inputMode="decimal" placeholder="0.00" value={service.unitPrice} onChange={(event) => editService(line, { unitPrice: event.target.value })} /></label>
            <label className={label}>GST<select aria-label={`GST for ${name}`} className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm" value={service.gstRate} onChange={(event) => editService(line, { gstRate: event.target.value })}>{VALID_GST_SLABS.map((rate) => <option key={rate} value={String(rate)}>{rate}%</option>)}</select></label>
            <label className={label}>Discount ₹<Input aria-label={`Discount for ${name}`} className={numberField} type="number" min="0" step="0.01" inputMode="decimal" placeholder="0" value={service.discount} onChange={(event) => editService(line, { discount: event.target.value })} /></label>
            <label className={label}>SAC / HSN<Input aria-label={`SAC or HSN for ${name}`} className="h-9 px-2" maxLength={20} placeholder="998714" value={service.hsnCode} onChange={(event) => editService(line, { hsnCode: event.target.value })} /></label>
          </div>
          <div className="flex items-center justify-between gap-2"><span className="text-xs text-muted-foreground">{pricesIncludeTax ? 'Price includes GST' : 'GST added on top'} · no stock used</span><span className="text-sm font-medium tabular-nums">{money(lineTax[index].taxable)}</span></div>
        </div>
        <Button type="button" variant="ghost" size="icon" className="h-9 w-8 shrink-0 text-muted-foreground hover:text-destructive" aria-label={`Remove ${name}`} onClick={() => removeLines(new Set([lineKey(line)]))}><Trash2 className="h-4 w-4" /></Button>
      </div>
    </div>;
  };

  // The Guest house till keeps its header buttons small, so they fit on one line on a phone.
  /** Phone: one food-app style row per product: details on the left, picture with ADD (or a − qty + stepper once in the cart) on the right. */
  function renderPhoneItem(product: Product) {
    const line = cart.find((item) => item.product?.id === product.id && !item.isFree);
    const left = stockLeft(product);
    const soldOut = left != null && left <= 0 && !line;
    const pick = () => (product.isTemplate ? setGridFor(product) : add(product));
    return <li key={product.id} className="flex gap-3 px-2 py-4">
      <div className="min-w-0 flex-1">
        <p className="line-clamp-2 font-semibold leading-snug">{product.description}</p>
        <p className="mt-0.5 font-semibold tabular-nums">{money(product.sellingPrice)}</p>
        <p className="mt-1 truncate text-xs text-muted-foreground"><span className="whitespace-nowrap">{product.productCode}</span> · GST {product.gstRate ?? 0}%</p>
        {productStock(product, 'pos-stock-left')}
        {product.reservedStock ? <p className="text-xs text-amber-700 dark:text-amber-400" data-testid="pos-reserved">{product.availableStock ?? 0} free · {product.reservedStock} reserved for orders</p> : null}
      </div>
      <div className="w-28 shrink-0 self-center">
          {line && !product.isTemplate ? <div className="flex h-10 items-center justify-between overflow-hidden rounded-xl border border-primary bg-card text-primary shadow-md">
            <button type="button" className="flex h-full w-9 items-center justify-center" aria-label={`One less ${product.description}`} onClick={() => update(line, line.quantity - 1)}><Minus className="h-4 w-4" /></button>
            <span className="text-sm font-bold tabular-nums" aria-live="polite">{line.quantity}</span>
            <button type="button" className="flex h-full w-9 items-center justify-center" aria-label={`One more ${product.description}`} onClick={() => add(product)}><Plus className="h-4 w-4" /></button>
          </div> : <button type="button" disabled={soldOut} className="h-10 w-full rounded-xl border border-primary/40 bg-card text-sm font-bold uppercase tracking-wide text-primary shadow-md active:scale-95 disabled:opacity-50" aria-label={product.isTemplate ? `Pick a variant of ${product.description}` : `Add ${product.description}`} onClick={pick}>{product.isTemplate ? 'Choose' : soldOut ? 'Sold out' : 'Add'}</button>}
        </div>
    </li>;
  }

  const headerButtonSize = guestHouse ? 'sm' : 'default';
  const paymentField = <div className="space-y-2"><Label htmlFor="pos-payment-method">Payment method</Label><Select value={paymentMethod} onValueChange={setPaymentMethod}><SelectTrigger id="pos-payment-method"><SelectValue /></SelectTrigger><SelectContent>{methods.map((m) => <SelectItem key={m} value={m}>{paymentMethodLabel(m)}</SelectItem>)}</SelectContent></Select></div>;
  // What to give back (or how much is short) once an amount received is typed.
  const changeNote = cart.length && tendered.trim() !== '' ? (shortBy > 0 ? <p className="text-sm font-medium text-destructive" data-testid="pos-change">Short by {money(shortBy)}</p> : <p className="flex justify-between rounded-md bg-emerald-50 px-3 py-2 text-sm font-semibold text-emerald-800 dark:bg-emerald-500/10 dark:text-emerald-300" data-testid="pos-change"><span>Change to give back</span><span className="tabular-nums">{money(Math.max(0, changeDue))}</span></p>) : null;
  const amountField = <div className="space-y-2"><Label htmlFor="pos-tendered">Amount received</Label><Input id="pos-tendered" type="number" inputMode="decimal" min="0" step="0.01" value={tendered} placeholder={total.toFixed(2)} onChange={(event) => setTendered(event.target.value)} />{guestHouse ? null : changeNote}</div>;

  const cartCard = <Card ref={cartRef} className="scroll-mt-28"><CardHeader className={guestHouse ? 'flex flex-row flex-wrap items-center justify-between gap-2 space-y-0 p-4 sm:p-6' : 'flex flex-row flex-wrap items-center justify-between gap-2 space-y-0'}><CardTitle>{guestHouse && cart.length ? `Cart · ${qtyText(itemCount)} item${itemCount === 1 ? '' : 's'}` : 'Cart'}</CardTitle><div className="flex flex-wrap items-center gap-3"><Button type="button" variant="outline" size="sm" onClick={() => addService()}><Plus className="mr-1 h-3.5 w-3.5" />{guestHouse ? 'Other item' : 'Service line'}</Button>{cart.length > 1 ? <Button type="button" variant={arranging ? 'default' : 'outline'} size={headerButtonSize} onClick={() => { setArranging((on) => !on); setDragIndex(null); }} aria-pressed={arranging} title={arranging ? 'Finish rearranging the bill' : 'Rearrange the bill: drag the items'}>{arranging ? 'Done arranging' : 'Edit order'}</Button> : null}{cart.length && !guestHouse ? <><label className="flex cursor-pointer items-center gap-1.5 text-xs text-muted-foreground"><input type="checkbox" className="h-4 w-4 accent-primary" aria-label="Select all items" checked={allSelected} onChange={() => setSelected(allSelected ? new Set() : new Set(cart.map(lineKey)))} />Select all</label><Button type="button" variant="outline" size="sm" className="text-destructive" disabled={!selectedCount} onClick={() => removeLines(new Set(cart.filter((line) => selected.has(lineKey(line))).map(lineKey)))}><Trash2 className="mr-1 h-3.5 w-3.5" />Remove selected{selectedCount ? ` (${selectedCount})` : ''}</Button></> : null}</div></CardHeader><CardContent className={guestHouse ? 'space-y-4 p-4 pt-0 sm:p-6 sm:pt-0' : 'space-y-4'}>{cart.length === 0 ? <p className="py-8 text-center text-sm text-muted-foreground">{guestHouse ? 'Tap a menu item to add it.' : 'Your cart is empty.'}</p> : <div className={guestHouse ? '' : 'space-y-3'}>{cart.map((line, index) => { const dropProps = arranging ? cartDragProps(index) : {} as Record<string, unknown>; const itemName = line.service ? lineName(line) : line.product!.description; return line.service ? renderService(line, index, dropProps) : <div key={lineKey(line)} {...dropProps} className={cn('space-y-2 border-b pb-3', dragIndex === index && 'opacity-40')}><div className="flex items-start gap-2">{arranging ? cartHandle(index, `${itemName}${line.isFree ? ' (free)' : ''}`) : null}<input type="checkbox" className="mt-2.5 h-4 w-4 shrink-0 accent-primary" aria-label={`Select ${line.product!.description}${line.isFree ? ' (free)' : ''}`} checked={selected.has(lineKey(line))} onChange={() => toggleSelected(line)} /><div className="min-w-0 flex-1 pt-1"><p className="break-words font-medium leading-snug" title={line.product!.description}>{line.product!.description}</p><p className="text-xs text-muted-foreground"><span className="whitespace-nowrap">{line.product!.productCode}</span> · {line.isFree ? <span className="font-medium text-emerald-700 dark:text-emerald-400">Free</span> : <>{money(priceOf(line, index))} each{suggestions.get(String(index))?.appliedRuleIds.length ? <span className="ml-1 text-emerald-700 dark:text-emerald-400">offer</span> : null}</>}</p>{line.isFree ? null : productStock(line.product!, 'pos-cart-stock-left')}</div><div className="flex shrink-0 flex-col items-end gap-1"><div className="flex items-center overflow-hidden rounded-md border"><button type="button" className="flex h-9 w-8 items-center justify-center text-muted-foreground transition hover:bg-accent hover:text-foreground" aria-label={`One less ${line.product!.description}${line.isFree ? ' (free)' : ''}`} onClick={() => update(line, line.quantity - 1)}><Minus className="h-3.5 w-3.5" /></button><input aria-label={`Quantity for ${line.product!.description}${line.isFree ? ' (free)' : ''}`} className="h-9 w-11 border-x bg-transparent text-center text-sm tabular-nums outline-none [appearance:textfield] focus:bg-accent [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none" type="number" min="1" inputMode="numeric" value={line.quantity} onChange={(event) => update(line, Number(event.target.value))} /><button type="button" className="flex h-9 w-8 items-center justify-center text-muted-foreground transition hover:bg-accent hover:text-foreground" aria-label={`One more ${line.product!.description}${line.isFree ? ' (free)' : ''}`} onClick={() => update(line, line.quantity + 1)}><Plus className="h-3.5 w-3.5" /></button></div><p className="whitespace-nowrap text-right text-sm font-medium tabular-nums">{money(lineTax[index].taxable)}</p></div><Button type="button" variant="ghost" size="icon" className="h-9 w-8 shrink-0 text-muted-foreground hover:text-destructive" aria-label={`Remove ${line.product!.description}${line.isFree ? ' (free)' : ''}`} onClick={() => removeLines(new Set([lineKey(line)]))}><Trash2 className="h-4 w-4" /></Button></div>{serialsOn && line.product!.isSerialised ? <SerialPicker className="pl-6" productId={line.product!.id} shopId={shopId} quantity={line.quantity} value={line.serialNumbers ?? []} onChange={(serialNumbers) => setCart((items) => items.map((item) => (item === line ? { ...item, serialNumbers } : item)))} label={`Serials of ${line.product!.description}`} /> : null}</div>; })}</div>}
        <FreeOffers offers={offers} products={cart.flatMap((line) => (line.product ? [line.product] : []))} onAdd={(offer) => addFree(offer.productId, offer.quantity)} />
        {/* The Guest house till shows only the total when nothing in the cart has GST. */}
        <div className="space-y-1 border-t pt-4" data-testid="pos-totals">{guestHouse && !totals.totalTax ? null : <><div className="flex justify-between text-sm text-muted-foreground"><span>Before tax</span><span className="tabular-nums">{money(totals.subtotalBeforeTax)}</span></div><div className="flex justify-between text-sm text-muted-foreground"><span>GST{totals.totalCess ? ' and cess' : ''}</span><span className="tabular-nums">{money(totals.totalTax)}</span></div></>}<div className="flex justify-between text-lg font-semibold"><span>Total</span><span className="tabular-nums">{money(total)}</span></div></div>
        {guestHouse ? <ParcelTimingField manualId={manualSlotId} onManualChange={setManualSlotId} onChange={setParcelSlot} /> : null}
        <div className="space-y-2"><Label htmlFor="pos-customer">Customer</Label><Select value={customerId} onValueChange={setCustomerId}><SelectTrigger id="pos-customer"><SelectValue /></SelectTrigger><SelectContent><SelectItem value={WALK_IN_OPTION}>{guestHouse ? TOKEN_CUSTOMER : 'Walk-in customer'}</SelectItem>{guestHouse ? GUEST_HOUSE_SALE_TYPES.map((type) => <SelectItem key={type} value={saleTypeOption(type)}>{type}</SelectItem>) : null}{namedCustomers.map((customer) => <SelectItem key={customer.id} value={customer.id}>{customer.customerName}</SelectItem>)}</SelectContent></Select></div>
        {walkIn ? <div className="grid gap-3 sm:grid-cols-2" data-testid="pos-walk-in"><div className="space-y-2"><Label htmlFor="pos-walk-in-name">{guestHouse ? "Customer's name (optional)" : "Customer's name *"}</Label><Input id="pos-walk-in-name" required={!guestHouse} maxLength={120} autoComplete="off" value={walkInName} onChange={(event) => setWalkInName(event.target.value)} /></div><div className="space-y-2"><Label htmlFor="pos-walk-in-phone">Mobile number (optional)</Label><Input id="pos-walk-in-phone" type="tel" inputMode="tel" maxLength={20} autoComplete="off" value={walkInPhone} onChange={(event) => setWalkInPhone(event.target.value)} /></div></div> : null}
        {guestHouse ? <div className="grid grid-cols-2 items-start gap-3">{paymentField}{amountField}</div> : <>{paymentField}{amountField}</>}
        {guestHouse ? changeNote : null}
        <Button className={cn(guestHouse ? 'h-12 w-full text-base' : 'w-full', isPhone && 'sticky bottom-2 z-10 h-12 text-base shadow-lg')} disabled={busy || !cart.length || needsShift} onClick={() => void complete()}>{busy ? 'Completing sale…' : 'Complete sale'}</Button>
        {needsShift ? <p className="text-center text-xs text-muted-foreground">Open a shift on this till to sell.</p> : null}
        {lastReceipt && !cart.length ? <Button variant="outline" className="w-full" onClick={() => { if (!printReceipt(lastReceipt)) toast.error('Allow pop-ups to print the receipt'); }}>Print receipt {lastReceipt.invoiceNumber}</Button> : null}
      </CardContent></Card>;
  return <AppLayout active="Point of sale"><div className={guestHouse ? 'space-y-4 pb-24 sm:space-y-6 sm:pb-0' : 'space-y-6'}>
    <PageHeader title="Point of sale" description={guestHouse ? 'Tap menu items to bill them, then take payment.' : 'Scan or search products, take payment, and issue a GST invoice.'}>{hasPermission(user, 'report:view') ? <Button variant="outline" size={headerButtonSize} asChild><Link to="/pos/day-summary">Day summary</Link></Button> : null}{hasPermission(user, 'shop:write') ? <Button variant="outline" size={headerButtonSize} asChild><Link to="/pos/profiles">Till profiles</Link></Button> : null}{seesSales ? <Button variant="outline" size={headerButtonSize} onClick={() => navigate('/invoices')}>{guestHouse ? 'Invoices' : 'View invoices'}</Button> : null}</PageHeader>
    {profiles.length > 1 ? <div className="flex flex-wrap items-center gap-2" data-testid="pos-profile-picker"><Label htmlFor="pos-profile">Till</Label><select id="pos-profile" className="h-9 rounded-md border border-input bg-background px-2 text-sm" value={profile?.id ?? ''} onChange={(event) => pickProfile(event.target.value)}>{profiles.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>{profile?.priceList ? <span className="text-xs text-muted-foreground">Prices from {profile.priceList.name}</span> : null}</div> : profile ? <p className="text-sm text-muted-foreground" data-testid="pos-profile-picker">Till: {profile.name}{profile.priceList ? ` · prices from ${profile.priceList.name}` : ''}</p> : null}
    <ShiftPanel shopId={shopId || undefined} profile={profile} shift={shift} canEdit={hasAnyPermission(user, 'shop:write', 'pos:sell')} />
    <div className="grid gap-6 lg:grid-cols-[1fr_420px]">
      {mode === 'menu' ? <Card><CardHeader className="space-y-3 p-4 sm:p-6"><CardTitle>Menu</CardTitle><Input aria-label="Search the menu" type="search" placeholder="Search the menu" value={search} onChange={(event) => setSearch(event.target.value)} autoFocus={!phoneScreen()} /></CardHeader><CardContent className="p-4 pt-0 sm:p-6 sm:pt-0"><CanteenMenu companyId={user?.companyId ?? user?.id ?? 'local'} shopId={user?.shopId} canEdit={hasAnyPermission(user, 'shop:write', 'pos:sell')} search={search} onPick={addMenuItem} counts={menuCounts} /></CardContent></Card> : mode === 'products' ? <Card><CardHeader><CardTitle>Products</CardTitle><Input aria-label="Search by product or barcode" placeholder="Search by product or barcode" value={search} onChange={(event) => setSearch(event.target.value)} autoFocus /></CardHeader><CardContent>{isPhone ? <ul className="-mx-2 divide-y divide-dashed" data-testid="pos-phone-menu">{listed.map((product) => renderPhoneItem(product))}</ul> : null}<div className={isPhone ? 'hidden' : 'grid gap-3 sm:grid-cols-2 xl:grid-cols-3'}>{isPhone ? null : listed.map((product) => <button key={product.id} type="button" className="rounded-lg border p-3 text-left transition hover:border-primary hover:bg-accent" onClick={() => (product.isTemplate ? setGridFor(product) : add(product))}><p className="font-medium">{product.description}</p><p className="text-xs text-muted-foreground"><span className="whitespace-nowrap">{product.productCode}</span> · GST {product.gstRate ?? 0}%</p><p className="mt-2 font-semibold tabular-nums">{money(product.sellingPrice)}{product.isTemplate ? <span className="ml-2 text-xs font-normal text-primary">Pick a variant</span> : null}</p>{productStock(product, 'pos-stock-left')}{product.reservedStock ? <p className="text-xs text-amber-700 dark:text-amber-400" data-testid="pos-reserved">{product.availableStock ?? 0} free · {product.reservedStock} reserved for orders</p> : null}</button>)}</div>{listed.length > 0 && <div className="mt-4 flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground" data-testid="pos-product-count"><span>{listed.length} of {totalListed} products in stock</span>{totalListed > listed.length && shown < POS_MAX_SHOWN ? <Button type="button" variant="outline" size="sm" disabled={products.isFetching} onClick={() => setShown((n) => Math.min(POS_MAX_SHOWN, n + POS_PAGE_SIZE))}>{products.isFetching ? 'Loading…' : 'Show more'}</Button> : totalListed > listed.length ? <span>Search to find the rest</span> : null}</div>}{products.isLoading && <p className="py-8 text-center text-sm text-muted-foreground">Loading products…</p>}{!products.isLoading && !listed.length && <div className="space-y-3 py-8 text-center"><p className="text-sm text-muted-foreground">{search.trim() ? 'No product in stock matches.' : 'No products in stock.'}</p>{search.trim() ? <Button type="button" variant="outline" size="sm" onClick={() => { addService(search.trim()); setSearch(''); }}><Plus className="mr-1 h-3.5 w-3.5" />Add “{search.trim()}” as a service</Button> : null}</div>}</CardContent></Card> : null}
      {isPhone ? (cartOpen ? createPortal(<div className="fixed inset-0 z-[60] flex flex-col bg-muted/40 dark:bg-background" role="dialog" aria-modal="true" aria-label="Your cart" data-testid="pos-cart-sheet">
        <div className="flex items-center gap-2 border-b bg-card px-2 pb-2 pt-[calc(8px+env(safe-area-inset-top))] shadow-xs">
          <Button type="button" variant="ghost" size="icon" className="h-11 w-11" aria-label="Back to the menu" onClick={() => setCartOpen(false)}><ArrowLeft className="h-5 w-5" /></Button>
          <div className="min-w-0"><p className="text-base font-semibold leading-tight">Your cart</p><p className="text-xs text-muted-foreground">{cart.length ? `${qtyText(itemCount)} item${itemCount === 1 ? '' : 's'} · ${money(total)}` : 'Nothing added yet'}</p></div>
        </div>
        <div className="flex-1 overflow-y-auto overscroll-contain p-3 pb-[calc(16px+env(safe-area-inset-bottom))]">{cartCard}{cart.length ? null : <Button type="button" variant="outline" className="mt-3 h-11 w-full" onClick={() => setCartOpen(false)}>Add items</Button>}</div>
      </div>, document.body) : null) : cartCard}
    </div>
    {/* Guest house, phone only: the cart is below the menu, so its count and total stay in view with a way to it.
        Put on the body: the page's enter animation transforms its content, which would pin a fixed bar to it.
        Under the floating Ask AI button (bottom right), with room kept for it. */}
    {cartBarOn && cart.length && !cartInView && !cartOpen ? createPortal(<div className="m-lift m-pos-cart-bar fixed inset-x-0 bottom-0 z-30 flex items-center justify-between gap-3 border-t bg-background/95 py-3 pl-4 pr-20 shadow-[0_-4px_12px_rgba(0,0,0,0.06)] backdrop-blur md:hidden" data-testid="pos-cart-bar">
      <div className="min-w-0"><p className="text-xs text-muted-foreground">{qtyText(itemCount)} item{itemCount === 1 ? '' : 's'}</p><p className="text-lg font-semibold tabular-nums">{money(total)}</p></div>
      <Button type="button" className="h-11 px-5" onClick={() => (isPhone ? setCartOpen(true) : cartRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }))}>View cart<span aria-hidden="true" className="ml-1">›</span></Button>
    </div>, document.body) : null}
    <VariantGridDialog template={gridFor} shopId={shopId || undefined} onClose={() => setGridFor(null)} onAdd={(picks) => { if (gridFor) addVariants(gridFor, picks); }} />
  </div></AppLayout>;
}
