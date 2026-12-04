import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { Input } from '@/components/ui/input';
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover';
import { cn } from '@/lib/cn';
import { formatMoney } from '@/lib/format-money';

/** What the picker needs from a product; pages pass their own richer rows. */
export type PickableProduct = {
  id: string;
  productCode: string;
  description: string;
  isTemplate?: boolean;
  brand?: string | null;
  category?: string | null;
  hsnCode?: string | null;
  uom?: string | null;
  currentStock?: number | null;
  sellingPrice?: number | null;
  purchasePrice?: number | null;
};

/** How many matches the list shows at once; typing more narrows it. */
const MAX_SHOWN = 50;

const norm = (value: string | null | undefined) => (value ?? '').toLowerCase();

/**
 * Products matching what was typed, best first: every word typed must appear in
 * the code, name, brand, category or HSN code. An exact code comes first, then
 * codes and names that start with it.
 */
export function searchProducts<T extends PickableProduct>(products: T[], query: string, limit = MAX_SHOWN): T[] {
  const q = query.trim().toLowerCase();
  if (!q) return products.slice(0, limit);
  const words = q.split(/\s+/);
  const scored: Array<{ product: T; score: number; index: number }> = [];
  products.forEach((product, index) => {
    const code = norm(product.productCode);
    const name = norm(product.description);
    const haystack = [code, name, norm(product.brand), norm(product.category), norm(product.hsnCode)].join(' ');
    if (!words.every((word) => haystack.includes(word))) return;
    let score = 4;
    if (code === q) score = 0;
    else if (code.startsWith(q)) score = 1;
    else if (name.startsWith(q)) score = 2;
    else if (name.split(/[\s\-/(),.]+/).some((part) => part.startsWith(words[0]))) score = 3;
    scored.push({ product, score, index });
  });
  scored.sort((a, b) => a.score - b.score || a.index - b.index);
  return scored.slice(0, limit).map((entry) => entry.product);
}

export const productLabel = (product: PickableProduct) => `${product.productCode} — ${product.description}`;

type LeadingOption = {
  label: string;
  /** Gets what was typed when picked from the typed entry, '' from the entry above the products. */
  onSelect: (typed: string) => void;
  /**
   * Also offer it after the matches once something is typed, e.g. "Add “Fitting” as a service line",
   * so typed text that is not a product is kept instead of thrown away. Enter or Tab picks it when
   * nothing matches.
   */
  typedLabel?: (typed: string) => string;
};

/**
 * Type-to-search product box for item lines, like a billing counter: type part
 * of a name or code and the matching products drop down; arrow keys move, Enter
 * (or a click) picks. A barcode scanner that types the code and Enter picks it
 * straight away.
 */
export function ProductPicker<T extends PickableProduct>({
  products,
  value,
  onSelect,
  ariaLabel,
  placeholder = 'Type product name or code…',
  price,
  leadingOption,
  leadingSelected = false,
  disabled = false,
  className,
  id,
}: {
  products: T[];
  /** The picked product's id ('' or undefined when none). */
  value?: string | null;
  onSelect: (product: T) => void;
  ariaLabel: string;
  placeholder?: string;
  /** Which price to show beside each match. */
  price?: 'selling' | 'purchase';
  /** An entry above the products, such as "Service line" on a purchase order. */
  leadingOption?: LeadingOption;
  /** Shows the leading option's label in the box when no product is picked. */
  leadingSelected?: boolean;
  disabled?: boolean;
  className?: string;
  id?: string;
}) {
  const listId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  /** What the user is typing; null while the box shows the picked product. */
  const [query, setQuery] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);

  const selected = useMemo(() => (value ? products.find((p) => p.id === value) : undefined), [products, value]);
  const matches = useMemo(() => (open ? searchProducts(products, query ?? '') : []), [open, products, query]);
  const typed = query?.trim() ?? '';
  const showLeading = Boolean(leadingOption) && !typed;
  const showTyped = Boolean(leadingOption?.typedLabel) && Boolean(typed);
  /** Where the typed entry sits: after the matches, so a scanned code still picks its product first. */
  const typedIndex = matches.length;
  const optionCount = matches.length + (showLeading || showTyped ? 1 : 0);

  useEffect(() => {
    if (!open) return;
    listRef.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)?.scrollIntoView?.({ block: 'nearest' });
  }, [active, open]);

  const shown = query ?? (selected ? productLabel(selected) : leadingSelected && leadingOption ? leadingOption.label : '');

  const close = () => {
    setOpen(false);
    setQuery(null);
  };

  const pickAt = (index: number) => {
    if (showLeading && index === 0) {
      leadingOption!.onSelect('');
    } else if (showTyped && index === typedIndex) {
      leadingOption!.onSelect(typed);
    } else {
      const product = matches[index - (showLeading ? 1 : 0)];
      if (!product) return;
      onSelect(product);
    }
    close();
  };

  const openList = () => {
    if (disabled) return;
    setActive(0);
    setOpen(true);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault();
        if (!open) openList();
        else setActive((i) => Math.min(i + 1, Math.max(optionCount - 1, 0)));
        break;
      case 'ArrowUp':
        event.preventDefault();
        setActive((i) => Math.max(i - 1, 0));
        break;
      case 'Enter':
        // Never submit the surrounding form from the product box.
        event.preventDefault();
        if (open && optionCount > 0) pickAt(active);
        break;
      case 'Escape':
        if (open || query !== null) {
          event.preventDefault();
          event.stopPropagation();
          close();
        }
        break;
      case 'Tab':
        // Typed text that matches no product becomes the typed entry rather than being lost.
        if (open && showTyped && matches.length === 0) pickAt(typedIndex);
        else close();
        break;
      default:
        break;
    }
  };

  const activeId = open && optionCount > 0 ? `${listId}-${active}` : undefined;

  return (
    <Popover open={open && !disabled} onOpenChange={(next) => (next ? openList() : close())}>
      <PopoverAnchor asChild>
        <Input
          ref={inputRef}
          id={id}
          type="text"
          role="combobox"
          aria-label={ariaLabel}
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={activeId}
          autoComplete="off"
          spellCheck={false}
          disabled={disabled}
          placeholder={placeholder}
          title={selected ? productLabel(selected) : undefined}
          className={cn('min-w-0 truncate', className)}
          value={shown}
          onChange={(event) => {
            const typed = event.target.value;
            // Typing after a pick starts a new search instead of adding to the picked name.
            setQuery(query === null && shown && typed.startsWith(shown) ? typed.slice(shown.length) : typed);
            setActive(0);
            if (!open) setOpen(true);
          }}
          onClick={() => {
            if (!open) openList();
          }}
          onFocus={(event) => event.currentTarget.select()}
          onBlur={() => close()}
          onKeyDown={onKeyDown}
        />
      </PopoverAnchor>
      <PopoverContent
        align="start"
        sideOffset={4}
        className="w-auto min-w-[max(var(--radix-popover-trigger-width),20rem)] max-w-[min(32rem,calc(100vw-2rem))] p-1"
        onOpenAutoFocus={(event) => event.preventDefault()}
        onCloseAutoFocus={(event) => event.preventDefault()}
        onPointerDownOutside={(event) => {
          if (inputRef.current?.contains(event.target as Node)) event.preventDefault();
        }}
        // Keep focus in the box while an option is clicked.
        onMouseDown={(event) => event.preventDefault()}
      >
        <div ref={listRef} id={listId} role="listbox" aria-label={`${ariaLabel} matches`} className="max-h-72 overflow-y-auto">
          {showLeading ? (
            <div
              id={`${listId}-0`}
              data-index={0}
              role="option"
              aria-selected={active === 0}
              className={cn(
                'cursor-pointer rounded-sm px-2.5 py-2 text-sm text-muted-foreground',
                active === 0 && 'bg-accent text-accent-foreground',
              )}
              onMouseEnter={() => setActive(0)}
              onClick={() => pickAt(0)}
            >
              {leadingOption!.label}
            </div>
          ) : null}
          {matches.map((product, i) => {
            const index = i + (showLeading ? 1 : 0);
            const amount = price === 'selling' ? product.sellingPrice : price === 'purchase' ? product.purchasePrice : undefined;
            const details = [
              amount != null && Number.isFinite(Number(amount)) ? formatMoney(Number(amount)) : null,
              product.currentStock != null ? `${product.currentStock}${product.uom ? ` ${product.uom}` : ''} in stock` : null,
            ].filter(Boolean);
            return (
              <div
                key={product.id}
                id={`${listId}-${index}`}
                data-index={index}
                role="option"
                aria-selected={active === index}
                className={cn(
                  'flex cursor-pointer items-baseline justify-between gap-3 rounded-sm px-2.5 py-2 text-sm',
                  active === index && 'bg-accent text-accent-foreground',
                  product.id === value && 'font-medium',
                )}
                onMouseEnter={() => setActive(index)}
                onClick={() => pickAt(index)}
              >
                <span className="min-w-0">
                  <span className="font-medium">{product.productCode}</span>
                  {' — '}
                  {product.description}
                  {product.isTemplate ? <span className="text-primary"> · pick variants</span> : null}
                </span>
                {details.length > 0 ? (
                  <span aria-hidden="true" className="shrink-0 text-xs tabular-nums text-muted-foreground">
                    {details.join(' · ')}
                  </span>
                ) : null}
              </div>
            );
          })}
          {matches.length === 0 ? (
            <p className="px-2.5 py-3 text-center text-sm text-muted-foreground">
              {products.length === 0 ? 'No products yet' : `No products match “${typed}”`}
            </p>
          ) : null}
          {showTyped ? (
            <div
              id={`${listId}-${typedIndex}`}
              data-index={typedIndex}
              role="option"
              aria-selected={active === typedIndex}
              className={cn(
                'cursor-pointer rounded-sm border-t border-border px-2.5 py-2 text-sm font-medium text-primary',
                active === typedIndex && 'bg-accent text-accent-foreground',
              )}
              onMouseEnter={() => setActive(typedIndex)}
              onClick={() => pickAt(typedIndex)}
            >
              {leadingOption!.typedLabel!(typed)}
            </div>
          ) : null}
        </div>
      </PopoverContent>
    </Popover>
  );
}
