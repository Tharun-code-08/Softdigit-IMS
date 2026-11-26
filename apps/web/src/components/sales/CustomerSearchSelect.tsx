import { useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { ChevronDown, Plus } from '@/components/ui/icons';
import { Input } from '@/components/ui/input';
import { useDebouncedValue } from '@/hooks/use-debounced-value';
import { useCreateCustomer, useCustomer, useCustomerSearch, type Customer } from '@/hooks/use-customers';
import { getApiErrorMessage } from '@/lib/api-error';
import { cn } from '@/lib/cn';

type Props = {
  value: string;
  onValueChange: (customerId: string, customer?: Customer) => void;
  placeholder?: string;
  className?: string;
  disabled?: boolean;
  /** Id for the search input, so a visible <Label htmlFor> names it. */
  id?: string;
  /**
   * Let a typed name that matches no customer be added as a new customer on the spot
   * (from the list, or with Enter). The new customer is then selected.
   */
  allowCreate?: boolean;
  /** Store the new customer belongs to, when one is created here. */
  createShopId?: string;
};

export function CustomerSearchSelect({
  value,
  onValueChange,
  placeholder = 'Search customer by name or code…',
  className,
  disabled,
  id,
  allowCreate = false,
  createShopId,
}: Props) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const debouncedQuery = useDebouncedValue(query, 300);
  const containerRef = useRef<HTMLDivElement>(null);

  const { data: selectedCustomer } = useCustomer(value, !!value);
  const { data: searchResults = [], isFetching } = useCustomerSearch(
    open ? debouncedQuery : debouncedQuery || undefined,
  );

  const options = useMemo(() => {
    const map = new Map<string, Customer>();
    if (selectedCustomer) map.set(selectedCustomer.id, selectedCustomer);
    for (const row of searchResults) map.set(row.id, row);
    return [...map.values()].sort((a, b) => a.customerName.localeCompare(b.customerName));
  }, [searchResults, selectedCustomer]);

  const createCustomer = useCreateCustomer();
  const typedName = query.trim();
  // Offer to add the typed name unless a customer already has exactly that name.
  const canCreate =
    allowCreate &&
    typedName.length > 0 &&
    !options.some((c) => c.customerName.trim().toLowerCase() === typedName.toLowerCase());

  async function addTypedCustomer() {
    if (!canCreate || createCustomer.isPending) return;
    try {
      const created = await createCustomer.mutateAsync({ customerName: typedName, ...(createShopId ? { shopId: createShopId } : {}) });
      onValueChange(created.id, created);
      setQuery(created.customerName);
      setOpen(false);
      toast.success(`Customer "${created.customerName}" added`);
    } catch (err) {
      toast.error(getApiErrorMessage(err, 'Could not add the customer'));
    }
  }

  useEffect(() => {
    if (!value) return;
    if (selectedCustomer && !query) {
      setQuery(selectedCustomer.customerName);
    }
  }, [value, selectedCustomer, query]);

  useEffect(() => {
    function onDocClick(e: MouseEvent) {
      if (!containerRef.current?.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  return (
    <div ref={containerRef} className={cn('relative', className)}>
      <div className="relative">
        <Input
          id={id}
          aria-label={id ? undefined : placeholder}
          aria-autocomplete="list"
          className="h-9 pr-8"
          value={query}
          disabled={disabled}
          placeholder={placeholder}
          onFocus={() => setOpen(true)}
          onKeyDown={(e) => {
            // Enter adds the typed name when nothing is selected and no customer has that name.
            if (e.key === 'Enter' && !value && canCreate) {
              e.preventDefault();
              void addTypedCustomer();
            }
          }}
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
            // Typing over a picked customer's name unpicks it: the field holds what was typed.
            if (!e.target.value.trim() || (value && selectedCustomer && e.target.value !== selectedCustomer.customerName)) {
              onValueChange('');
            }
          }}
        />
        <ChevronDown className="pointer-events-none absolute right-2 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
      </div>
      {open && !disabled ? (
        <div className="absolute z-50 mt-1 max-h-56 w-full overflow-auto rounded-md border border-border bg-card py-1 shadow-lg">
          {canCreate && !isFetching && (
            <button
              type="button"
              className="flex w-full items-center gap-2 border-b border-border px-3 py-2 text-left text-sm font-medium text-primary hover:bg-muted disabled:opacity-60"
              disabled={createCustomer.isPending}
              onClick={() => void addTypedCustomer()}
            >
              <Plus className="h-4 w-4 shrink-0" aria-hidden="true" />
              {createCustomer.isPending ? 'Adding…' : <span className="truncate">Add “{typedName}” as a new customer</span>}
            </button>
          )}
          {isFetching ? (
            <p className="px-3 py-2 text-sm text-muted-foreground">Searching…</p>
          ) : options.length === 0 ? (
            canCreate ? null : <p className="px-3 py-2 text-sm text-muted-foreground">No customers found</p>
          ) : (
            options.map((c) => (
              <button
                key={c.id}
                type="button"
                className={cn(
                  'flex w-full flex-col items-start px-3 py-2 text-left text-sm hover:bg-muted',
                  c.id === value && 'bg-muted',
                )}
                onClick={() => {
                  onValueChange(c.id, c);
                  setQuery(c.customerName);
                  setOpen(false);
                }}
              >
                <span className="font-medium text-foreground">{c.customerName}</span>
                <span className="text-xs text-muted-foreground">{c.customerCode}</span>
              </button>
            ))
          )}
        </div>
      ) : null}
    </div>
  );
}
