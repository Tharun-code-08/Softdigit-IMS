import { useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Star, X } from '@/components/ui/icons';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { getApiErrorMessage } from '@/lib/api-error';
import { MOST_VIEWS, useSavedViews, type SavedView, type ViewsOf } from '../saved-views';

/** The person's own filters under a name: open one, keep the present ones, or remove one. */
export function SavedViews({ of, now, canSave, onOpen }: { of?: ViewsOf; now: SavedView['filters']; canSave: boolean; onOpen: (filters: Record<string, string>) => void }) {
  const { views, ready, add, remove } = useSavedViews(of);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const full = views.length >= MOST_VIEWS && !views.some((one) => one.name === name.trim());

  const keep = async (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim()) return;
    try {
      await add({ name: name.trim(), filters: now });
      toast.success('View saved');
      setName('');
      setOpen(false);
    } catch (error) {
      toast.error(getApiErrorMessage(error, 'Could not save the view'));
    }
  };
  const drop = (view: SavedView) => void remove(view.name).catch((error) => toast.error(getApiErrorMessage(error, 'Could not remove the view')));

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button type="button" variant="outline" size="sm"><Star aria-hidden="true" /> Saved views</Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="max-w-[calc(100vw-2rem)] space-y-3">
        {views.length === 0 ? <p className="text-sm text-muted-foreground">No saved views yet. Set the filters you use often and keep them under a name.</p> : (
          <ul className="space-y-1">
            {views.map((view) => (
              <li key={view.name} className="flex items-center gap-1">
                <Button type="button" variant="ghost" size="sm" className="min-w-0 flex-1 justify-start truncate" onClick={() => { onOpen(Object.fromEntries(Object.entries(view.filters).map(([key, value]) => [key, String(value ?? '')]))); setOpen(false); }}>{view.name}</Button>
                <Button type="button" variant="ghost" size="icon" className="h-8 w-8" aria-label={`Remove the view ${view.name}`} onClick={() => drop(view)}><X aria-hidden="true" /></Button>
              </li>
            ))}
          </ul>
        )}
        <form onSubmit={keep} className="space-y-2 border-t border-border pt-3">
          <Label htmlFor="crm-view-name">Keep the filters of now as</Label>
          <Input id="crm-view-name" value={name} maxLength={60} placeholder="Example: Exhibition, not called" onChange={(e) => setName(e.target.value)} />
          <Button type="submit" size="sm" disabled={!ready || !canSave || !name.trim() || full}>Save view</Button>
          {!canSave ? <p className="text-xs text-muted-foreground">Set a filter first.</p> : full ? <p className="text-xs text-muted-foreground">You have {MOST_VIEWS} views. Remove one first.</p> : null}
        </form>
      </PopoverContent>
    </Popover>
  );
}
