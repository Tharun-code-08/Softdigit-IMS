import { useEffect, useState } from 'react';

/** `value`, updated only after it has stopped changing for `delay` ms. */
export function useDebouncedValue<T>(value: T, delay = 300): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const id = setTimeout(() => setSettled(value), delay);
    return () => clearTimeout(id);
  }, [value, delay]);
  return settled;
}

type SearchInputProps = Omit<React.InputHTMLAttributes<HTMLInputElement>, 'onChange' | 'type'> & {
  label: string;
  value: string;
  onChange: (value: string) => void;
};

/** A labelled search box. Pair with useDebouncedValue to query as the admin types. */
export function SearchInput({ label, value, onChange, className, ...rest }: SearchInputProps) {
  return (
    <input
      {...rest}
      type="search"
      aria-label={label}
      value={value}
      onChange={(event) => onChange(event.target.value)}
      className={`w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm focus:border-slate-500 focus:outline-none sm:w-72 ${className ?? ''}`}
    />
  );
}
