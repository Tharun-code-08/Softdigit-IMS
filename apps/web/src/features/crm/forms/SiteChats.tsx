import { useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import { QueryState } from '@/components/shared';
import { ChoiceSelect } from '@/components/shared/choice-select';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { getApiErrorMessage } from '@/lib/api-error';
import { outsideAddress } from '../hooks';
import type { SiteChat } from '../types';
import { useSaveSiteChat, useSiteChats } from './hooks';
import { Copy } from './Share';

type Shop = { id: string; name: string };
const FRESH = { name: '', active: false, colour: '#1d4ed8', greeting: 'Hello! How can we help you?', consent: 'You may contact me about my question.', origins: [] as string[] };

/** The line a shop puts on its website. It works only on the addresses named for the box. */
export const chatCode = (address: string) => `<script src="${address}" async></script>`;

/** The chat boxes for the shop's own website: what visitors write lands in the inbox. */
export function SiteChats({ shops }: { shops: Shop[] }) {
  const chats = useSiteChats();
  const [open, setOpen] = useState<SiteChat | 'new' | null>(null);
  return (
    <section aria-label="Chat boxes" className="mt-6 space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-sm font-semibold">Chat on your website</h2>
        <Button type="button" size="sm" variant="outline" className="ml-auto" onClick={() => setOpen('new')}>New chat box</Button>
      </div>
      <QueryState query={chats} what="chat boxes" rows={2} cols={2} isEmpty={() => false}>
        {(data) => (
          <>
            {data.protection ? null : <p role="status" className="text-sm text-destructive">The spam check is not set up on this server, so a chat box cannot be opened yet.</p>}
            {data.boxes.length === 0 ? <p className="text-sm text-muted-foreground">None yet. Visitors write in it without signing in, and you answer in the inbox.</p> : (
              <ul className="space-y-3">
                {data.boxes.map((box) => (
                  <li key={box.id} className="rounded-xl border border-border bg-card p-4 text-sm">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="font-semibold">{box.name}</h3>
                      <Badge variant={box.active ? 'success' : 'outline'}>{box.active ? 'Open' : 'Closed'}</Badge>
                      <span className="text-muted-foreground">{[shops.find((one) => one.id === box.shopId)?.name, `${box.chats} chats`, box.origins.join(', ')].filter(Boolean).join(' · ')}</span>
                      <Button type="button" size="sm" variant="ghost" className="ml-auto" aria-label={`Change ${box.name}`} onClick={() => setOpen(box)}>Change</Button>
                    </div>
                    <div className="mt-2"><Copy label="To put it on your website" value={chatCode(outsideAddress(data.base, box.path))} /></div>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </QueryState>
      {open ? <Editor box={open === 'new' ? null : open} shops={shops} onClose={() => setOpen(null)} /> : null}
    </section>
  );
}

function Editor({ box, shops, onClose }: { box: SiteChat | null; shops: Shop[]; onClose: () => void }) {
  const save = useSaveSiteChat();
  const [typed, setTyped] = useState(() => (box ? { name: box.name, active: box.active, colour: box.colour, greeting: box.greeting, consent: box.consent, origins: box.origins } : FRESH));
  const [shopId, setShopId] = useState(box?.shopId ?? shops[0]?.id ?? '');
  const [sites, setSites] = useState(typed.origins.join('\n'));
  const set = (patch: Partial<typeof FRESH>) => setTyped((now) => ({ ...now, ...patch }));
  const origins = sites.split(/\s+/).filter(Boolean);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    save.mutate({ ...typed, id: box?.id, shopId, origins, name: typed.name.trim() }, { onSuccess: () => { toast.success('Saved'); onClose(); }, onError: (error) => toast.error(getApiErrorMessage(error, 'Could not save the chat box')) });
  };
  return (
    <Sheet open onOpenChange={(open) => { if (!open) onClose(); }}>
      <SheetContent className="overflow-y-auto">
        <SheetHeader><SheetTitle>{box ? 'Change the chat box' : 'New chat box'}</SheetTitle><SheetDescription>A button on your website that opens a chat with this shop.</SheetDescription></SheetHeader>
        <form className="space-y-4" onSubmit={submit}>
          <label className="block text-sm font-medium"><span className="mb-1 block">Name, for your staff</span><Input maxLength={80} value={typed.name} onChange={(event) => set({ name: event.target.value })} /></label>
          <div className="text-sm font-medium"><span className="mb-1 block">Shop that answers</span><ChoiceSelect aria-label="Shop that answers" value={shopId} onValueChange={setShopId} options={shops.map((one) => ({ value: one.id, label: one.name }))} /></div>
          <label className="block text-sm font-medium"><span className="mb-1 block">Addresses of your website, one on each line</span><Textarea rows={2} value={sites} placeholder="https://www.yourshop.in" onChange={(event) => setSites(event.target.value)} /></label>
          <p className="text-sm text-muted-foreground">It works nowhere else. With and without www are two addresses.</p>
          <label className="block text-sm font-medium"><span className="mb-1 block">Colour</span><input type="color" className="h-10 w-16 rounded-lg border border-border" value={typed.colour} onChange={(event) => set({ colour: event.target.value })} /></label>
          <label className="block text-sm font-medium"><span className="mb-1 block">First words of the chat</span><Textarea rows={2} maxLength={300} value={typed.greeting} onChange={(event) => set({ greeting: event.target.value })} /></label>
          <label className="block text-sm font-medium"><span className="mb-1 block">What they agree to before they write</span><Textarea rows={2} maxLength={500} value={typed.consent} onChange={(event) => set({ consent: event.target.value })} /></label>
          <div className="flex items-center gap-3 text-sm font-medium"><Switch aria-label="Open" checked={typed.active} onCheckedChange={(active) => set({ active })} /> Open</div>
          <Button type="submit" loading={save.isPending} disabled={!typed.name.trim() || !shopId || !typed.greeting.trim() || typed.consent.trim().length < 10 || (typed.active && origins.length === 0)}>Save</Button>
        </form>
      </SheetContent>
    </Sheet>
  );
}
