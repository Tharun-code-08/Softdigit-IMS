import { useState, type FormEvent } from 'react';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useConfirm } from '@/hooks/use-confirm';

type SavedFilter = {
  id: string;
  name: string;
  filterJson: Record<string, unknown>;
};

type ReportsSavedFiltersBarProps = {
  filters: SavedFilter[];
  selectedId?: string;
  onSelect: (filter: SavedFilter | null) => void;
  /** Saves the current filters under a name; resolves true when saved (the dialog then closes). */
  onSave: (name: string) => Promise<boolean> | boolean | void;
  onDelete: (id: string) => Promise<void> | void;
  isSaving?: boolean;
  isDeleting?: boolean;
};

const NONE = '__none__';

export function ReportsSavedFiltersBar({
  filters,
  selectedId,
  onSelect,
  onSave,
  onDelete,
  isSaving,
  isDeleting,
}: ReportsSavedFiltersBarProps) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const { confirm, confirmDialog } = useConfirm();
  const selected = filters.find((f) => f.id === selectedId);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) return;
    const saved = await onSave(trimmed);
    if (saved !== false) {
      setOpen(false);
      setName('');
    }
  };

  const remove = async () => {
    if (!selectedId) return;
    const ok = await confirm({
      title: `Delete the saved view "${selected?.name ?? ''}"?`,
      description: 'The view is removed for you. Your reports are not changed.',
      confirmLabel: 'Delete view',
      variant: 'destructive',
    });
    if (ok) await onDelete(selectedId);
  };

  return (
    <div className="flex flex-wrap items-center gap-1.5 max-md:flex-nowrap">
      <Select
        value={selectedId ?? NONE}
        onValueChange={(value) => {
          if (value === NONE) {
            onSelect(null);
            return;
          }
          const match = filters.find((f) => f.id === value) ?? null;
          onSelect(match);
        }}
      >
        <SelectTrigger className="h-8 w-[170px] text-xs max-md:min-w-0 max-md:flex-1 max-md:text-sm" aria-label="Saved filters">
          <SelectValue placeholder="Saved filters" />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={NONE}>Saved filters</SelectItem>
          {filters.map((filter) => (
            <SelectItem key={filter.id} value={filter.id}>
              {filter.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Button variant="outline" size="sm" className="h-8 text-xs" onClick={() => setOpen(true)} disabled={isSaving}>
        Save view
      </Button>
      <Button
        variant="ghost"
        size="sm"
        className="h-8 text-xs"
        onClick={() => void remove()}
        disabled={!selectedId || isDeleting}
      >
        Delete
      </Button>

      <Dialog open={open} onOpenChange={(next) => { setOpen(next); if (!next) setName(''); }}>
        <DialogContent className="sm:max-w-md">
          <form onSubmit={(e) => void submit(e)} className="space-y-4">
            <DialogHeader>
              <DialogTitle>Save this view</DialogTitle>
              <DialogDescription>Keeps the current filters for this report so you can open them again in one click.</DialogDescription>
            </DialogHeader>
            <div className="space-y-2">
              <Label htmlFor="saved-view-name">View name</Label>
              <Input
                id="saved-view-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="For example: Main store, this month"
                maxLength={80}
                autoFocus
              />
            </div>
            <DialogFooter className="gap-2">
              <Button type="button" variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
              <Button type="submit" disabled={!name.trim()} loading={isSaving} loadingLabel="Saving…">Save view</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      {confirmDialog}
    </div>
  );
}
