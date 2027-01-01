import { useState } from 'react';
import { TextField } from '@/components/kit/Fields';
import { QuickCategory } from '@/components/QuickCategory';
import { SelectField } from '@/components/SelectField';
import { useCategories } from '@/hooks/use-catalogue';

/** The first entry of the list, as on the website. No category has this name. */
const NEW_CATEGORY = '+ New category';

/** The category of a product: one of the company's, or a new one. */
export function CategoryField({ value, onChange, error, disabled }: { value: string; onChange: (category: string) => void; error?: string; disabled?: boolean }) {
  const { data: categories = [], isError } = useCategories();
  const [isAdding, setAdding] = useState(false);
  // Where the list could not be read, it can still be typed.
  if (isError && categories.length === 0) return <TextField label="Category *" value={value} onChange={onChange} error={error} disabled={disabled} placeholder="Stationery" maxLength={80} />;

  const names = categories.map(({ name }) => name);
  // A product keeps its category when that was taken off the list.
  const offered = [NEW_CATEGORY, ...(value && !names.includes(value) ? [value] : []), ...names];
  return (
    <>
      <SelectField
        label="Category"
        required
        placeholder="Choose a category"
        value={value}
        options={offered.map((name) => ({ value: name, label: name }))}
        onChange={(chosen) => (chosen === NEW_CATEGORY ? setAdding(true) : onChange(chosen))}
        error={error}
        disabled={disabled}
      />
      {isAdding ? <QuickCategory onAdded={({ name }) => onChange(name)} onClose={() => setAdding(false)} /> : null}
    </>
  );
}
