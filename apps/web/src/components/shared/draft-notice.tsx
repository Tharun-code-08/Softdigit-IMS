import { cn } from '@/lib/cn';
import type { FormDraft } from '@/hooks/use-form-draft';

/**
 * A quiet line under a create form's title saying the entries are kept as a draft, with a
 * button to throw the draft away and start again.
 */
export function DraftNotice({ draft, onDiscard, className }: { draft: FormDraft; onDiscard?: () => void; className?: string }) {
  if (!draft.savedAt && !draft.restored) return null;
  const time = draft.savedAt?.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return (
    <p className={cn('flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground', className)} role="status" data-testid="draft-notice">
      <span>
        {draft.restored ? 'Your unsaved entries were brought back.' : 'Draft saved on this device.'}
        {time ? ` Last saved ${time}.` : ''}
      </span>
      <button type="button" className="font-medium text-primary underline-offset-2 hover:underline" onClick={onDiscard ?? draft.discard}>
        Discard draft
      </button>
    </p>
  );
}
