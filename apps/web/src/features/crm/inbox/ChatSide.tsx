import { useState } from 'react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { ChoiceSelect } from '@/components/shared/choice-select';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { getApiErrorMessage } from '@/lib/api-error';
import { useCrmAccess } from '../access';
import { ChatTickets } from '../care/ChatTickets';
import { Facts, Panel, StatusPill } from '../components/bits';
import { useSetup, useShopPeople } from '../hooks';
import type { Chat } from '../types';
import { dayText, whenText } from '../when';
import { useChatLabels, useGiveChat, useHandOver, useMakeLead, useShareEarlier } from './hooks';

const MAY = { YES: 'Yes', NO: 'No', UNKNOWN: 'Not asked', ENDED: 'No longer' } as const;
const failed = (what: string) => (error: unknown) => toast.error(getApiErrorMessage(error, what));

function Owner({ chat }: { chat: Chat }) {
  const access = useCrmAccess();
  const give = useGiveChat(chat.id);
  const people = useShopPeople(chat.shop ? [chat.shop.id] : [], chat.manages);
  const may = access.write && !chat.handedOver && chat.shop !== null;
  if (may && chat.manages) {
    return <ChoiceSelect aria-label="Who answers" value={chat.owner?.id ?? ''} emptyLabel="Unassigned" onValueChange={(id) => give.mutate(id || null, { onError: failed('Could not give the chat') })} options={people.people.map((one) => ({ value: one.id, label: one.name }))} />;
  }
  return (
    <span className="flex flex-wrap items-center gap-2">
      {chat.owner?.name ?? 'Unassigned'}
      {may && !chat.owner ? <Button type="button" size="sm" variant="outline" loading={give.isPending} onClick={() => give.mutate(access.userId, { onError: failed('Could not take the chat') })}>Take it</Button> : null}
    </span>
  );
}

function Labels({ chat }: { chat: Chat }) {
  const access = useCrmAccess();
  const save = useChatLabels(chat.id);
  const [typed, setTyped] = useState('');
  const may = access.write && !chat.handedOver;
  const add = () => {
    if (!typed.trim()) return;
    save.mutate([...chat.labels, typed.trim()], { onSuccess: () => setTyped(''), onError: failed('Could not add the label') });
  };
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-1.5">
        {chat.labels.length === 0 ? <span className="text-sm text-muted-foreground">No labels</span> : null}
        {chat.labels.map((label) => (
          <Button key={label} type="button" size="sm" variant="outline" disabled={!may} aria-label={`Remove label ${label}`} onClick={() => save.mutate(chat.labels.filter((one) => one !== label), { onError: failed('Could not remove the label') })}>{label} {may ? '×' : ''}</Button>
        ))}
      </div>
      {may ? (
        <form className="flex gap-2" onSubmit={(event) => { event.preventDefault(); add(); }}>
          <Input aria-label="New label" maxLength={40} value={typed} placeholder="New label" onChange={(event) => setTyped(event.target.value)} />
          <Button type="submit" variant="outline" size="sm">Add</Button>
        </form>
      ) : null}
    </div>
  );
}

function HandOver({ chat }: { chat: Chat }) {
  const access = useCrmAccess();
  const handOver = useHandOver(chat.id);
  const [shopId, setShopId] = useState('');
  const [note, setNote] = useState('');
  const others = access.shops.filter((shop) => shop.id !== chat.shop?.id);
  if (!chat.manages || chat.handedOver || others.length === 0) return null;
  return (
    <Panel title={chat.shop ? 'Hand to another shop' : 'Give it to a shop'}>
      <div className="space-y-2">
        <ChoiceSelect aria-label="Shop for this chat" value={shopId} emptyLabel="Choose a shop" onValueChange={setShopId} options={others.map((shop) => ({ value: shop.id, label: shop.name }))} />
        {chat.shop ? <Input aria-label="What the new shop should know" maxLength={500} value={note} placeholder="What should they know?" onChange={(event) => setNote(event.target.value)} /> : null}
        {chat.shop ? <p className="text-xs text-muted-foreground">The new shop does not see what was said here.</p> : null}
        <Button type="button" size="sm" variant="outline" disabled={!shopId} loading={handOver.isPending} onClick={() => handOver.mutate({ shopId, ...(note.trim() ? { note: note.trim() } : {}) }, { onSuccess: () => { setShopId(''); setNote(''); toast.success('Chat handed over'); }, onError: failed('Could not hand the chat over') })}>{chat.shop ? 'Hand over' : 'Give'}</Button>
      </div>
    </Panel>
  );
}

export function ChatSide({ chat }: { chat: Chat }) {
  const access = useCrmAccess();
  const setup = useSetup();
  const makeLead = useMakeLead(chat.id);
  const share = useShareEarlier(chat.id);
  const calls = chat.permissions.find((one) => one.purpose === 'ENQUIRY');
  const offers = chat.permissions.find((one) => one.purpose === 'PROMOTION');
  const openLead = chat.lead && chat.lead.statusKind !== 'CLOSED' && chat.lead.statusKind !== 'CONVERTED';
  return (
    <div className="space-y-3">
      <Panel title="Answered by"><Owner chat={chat} /></Panel>
      <Panel title={chat.lead ? 'Lead' : chat.isCustomer ? 'Customer' : 'No lead yet'}>
        {chat.lead ? (
          <>
            <Facts rows={[
              { label: 'Status', value: <StatusPill setup={setup.data} statusKey={chat.lead.statusKey} kind={chat.lead.statusKind} /> },
              { label: 'Need', value: chat.lead.need, missing: 'Not written down' },
              { label: 'Follow-up', value: chat.lead.nextFollowUpAt ? whenText(chat.lead.nextFollowUpAt) : null, missing: 'Not planned' },
            ]} />
            <Button asChild size="sm" variant="outline" className="mt-3"><Link to={`/crm/leads/${chat.lead.id}`}>Open lead</Link></Button>
          </>
        ) : <p className="text-sm text-muted-foreground">{chat.isCustomer ? 'A customer writing about their order stays a chat.' : 'This chat made no lead.'}</p>}
        {!openLead && access.write && !chat.handedOver && chat.shop ? <Button type="button" size="sm" className="mt-3" loading={makeLead.isPending} onClick={() => makeLead.mutate(undefined, { onError: failed('Could not make the lead') })}>Make it a lead</Button> : null}
      </Panel>
      <ChatTickets chat={chat} />
      <Panel title="Labels"><Labels chat={chat} /></Panel>
      <Panel title="May we contact?">
        <Facts rows={[{ label: 'This enquiry', value: calls ? MAY[calls.state] : null }, { label: 'Offers', value: offers ? MAY[offers.state] : null }]} />
      </Panel>
      {chat.orders.length > 0 ? (
        <Panel title="Past orders">
          <ul className="space-y-1 text-sm">{chat.orders.map((order) => <li key={order.id} className="flex justify-between gap-2"><span>{order.soNumber}</span><span className="text-muted-foreground">{dayText(order.orderDate)}</span></li>)}</ul>
        </Panel>
      ) : null}
      {chat.earlier?.mayShare && !chat.handedOver ? (
        <Panel title="Earlier messages">
          <p className="mb-2 text-sm text-muted-foreground">{chat.earlier.shared ? 'This shop can read what was said before the handover.' : 'Only the earlier shop can read what was said before the handover.'}</p>
          <Button type="button" size="sm" variant="outline" loading={share.isPending} onClick={() => share.mutate(!chat.earlier!.shared, { onError: failed('Could not change it') })}>{chat.earlier.shared ? 'Stop sharing' : 'Share with this shop'}</Button>
        </Panel>
      ) : null}
      <HandOver key={chat.id} chat={chat} />
    </div>
  );
}
