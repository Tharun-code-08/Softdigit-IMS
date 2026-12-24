import { cn } from '@/lib/cn';
import { Field } from './fields';
import { HrIcon } from './icons';

/** 1.2 MB, or 84 KB. */
export const formatSize = (bytes: number) => (bytes >= 1_048_576 ? `${(bytes / 1_048_576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);

/** One file from this computer. The box looks like the other fields, with the browser's own file window underneath. */
export function FileField({ label, helper, error, accept, file, onChange, className }: {
  label: string; helper?: string; error?: string | null; accept: string; file: File | null; onChange: (file: File) => void; className?: string;
}) {
  return (
    <Field {...{ label, helper, error, className }}>
      {(control) => (
        <div className={cn('relative flex h-[52px] items-center gap-2.5 rounded-hr-control border bg-hr-surface px-3.5 focus-within:border-hr-accent focus-within:shadow-[inset_0_0_0_1px_var(--color-hr-accent)]', error ? 'border-hr-danger' : 'border-hr-control')}>
          <HrIcon name="file" size={20} className="shrink-0 text-hr-muted" />
          <span aria-hidden="true" className={cn('hr-body min-w-0 flex-1 truncate', !file && 'text-hr-muted')}>{file ? file.name : 'Choose a file'}</span>
          {file && <span className="hr-foot shrink-0 text-hr-muted">{formatSize(file.size)}</span>}
          <input
            {...control}
            type="file"
            accept={accept}
            onChange={(event) => {
              const chosen = event.target.files?.[0];
              // The same file can be chosen again after it was corrected.
              event.target.value = '';
              if (chosen) onChange(chosen);
            }}
            className="absolute inset-0 size-full cursor-pointer opacity-0"
          />
        </div>
      )}
    </Field>
  );
}
