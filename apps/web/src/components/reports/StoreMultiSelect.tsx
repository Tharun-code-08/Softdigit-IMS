import { useId } from 'react';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { ChevronDown } from '@/components/ui/icons';

type Store = { id: string; shopName: string };

/** "All stores", the one store's name, or "N selected stores". */
export function storeSelectionLabel(stores: readonly Store[], selected: readonly string[]): string {
  if (selected.length === 0) return 'All stores';
  if (selected.length === 1) return stores.find((s) => s.id === selected[0])?.shopName ?? '1 selected store';
  return `${selected.length} selected stores`;
}

/**
 * Pick several stores with checkboxes in a popover; an empty selection means every store the user may see.
 * Replaces a native multi-select that needed Ctrl/Cmd-click.
 */
export function StoreMultiSelect({ stores, selected, onChange, label = 'Stores' }: {
  stores: readonly Store[];
  selected: readonly string[];
  onChange: (next: string[]) => void;
  label?: string;
}) {
  const id = useId();
  const toggle = (storeId: string) =>
    onChange(selected.includes(storeId) ? selected.filter((s) => s !== storeId) : [...selected, storeId]);
  return (
    <div className="grid w-full gap-1 text-sm font-medium sm:w-auto">
      <span id={`${id}-label`}>{label}</span>
      <Popover>
        <PopoverTrigger asChild>
          <Button type="button" variant="outline" className="h-10 min-w-48 justify-between font-normal max-md:h-11 max-md:w-full max-md:min-w-0" aria-labelledby={`${id}-label ${id}-value`}>
            <span id={`${id}-value`} className="truncate">{storeSelectionLabel(stores, selected)}</span>
            <ChevronDown className="h-4 w-4 opacity-60" aria-hidden="true" />
          </Button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-64 p-2">
          <fieldset>
            <legend className="sr-only">{label}</legend>
            <label className="flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-sm hover:bg-muted">
              <input type="checkbox" className="h-4 w-4 accent-primary" checked={selected.length === 0} onChange={() => onChange([])} />
              All stores
            </label>
            <div className="my-1 h-px bg-border" />
            <div className="max-h-64 overflow-y-auto">
              {stores.map((store) => (
                <label key={store.id} className="flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-sm font-normal hover:bg-muted">
                  <input type="checkbox" className="h-4 w-4 accent-primary" checked={selected.includes(store.id)} onChange={() => toggle(store.id)} />
                  {store.shopName}
                </label>
              ))}
              {stores.length === 0 && <p className="px-2 py-1.5 text-sm text-muted-foreground">No stores to pick from.</p>}
            </div>
          </fieldset>
        </PopoverContent>
      </Popover>
    </div>
  );
}
