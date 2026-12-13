import { Upload } from '@/components/ui/icons';
import { cn } from '@/lib/cn';
import { buttonVariants } from '@/components/ui/button';

/** The app's button in place of the browser's file field, which stays in the page for the keyboard and screen readers. */
export function FilePicker({
  label,
  accept,
  multiple,
  chosen,
  onFiles,
}: {
  /** The field's accessible name, e.g. "Statement file". */
  label: string;
  accept: string;
  multiple?: boolean;
  /** The name of what was chosen, shown beside the button. */
  chosen?: string | null;
  onFiles: (files: File[]) => void;
}) {
  return (
    <label className="inline-flex max-w-full cursor-pointer flex-wrap items-center gap-3">
      <input
        type="file"
        aria-label={label}
        accept={accept}
        multiple={multiple}
        className="peer sr-only"
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          // So that choosing the same file again, after correcting it, is noticed.
          e.target.value = '';
          onFiles(files);
        }}
      />
      <span className={cn(buttonVariants({ variant: 'outline', size: 'sm' }), 'peer-focus-visible:ring-2 peer-focus-visible:ring-ring/40')}>
        <Upload className="h-4 w-4" aria-hidden="true" />
        Choose {multiple ? 'files' : 'file'}
      </span>
      <span className="min-w-0 break-all text-sm text-muted-foreground">{chosen || 'No file chosen'}</span>
    </label>
  );
}
