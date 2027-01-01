import type { Priority } from '../types';
import type { CareItem, CareKind, TicketKind } from './hooks';

export const PRIORITIES: { value: Priority; label: string }[] = [{ value: 'URGENT', label: 'Urgent' }, { value: 'HIGH', label: 'High' }, { value: 'NORMAL', label: 'Normal' }, { value: 'LOW', label: 'Low' }];
export const TICKET_KINDS: { value: TicketKind; label: string }[] = [{ value: 'COMPLAINT', label: 'Complaint' }, { value: 'QUESTION', label: 'Question' }, { value: 'REPAIR', label: 'Repair' }, { value: 'RETURN', label: 'Return or exchange' }, { value: 'DELIVERY', label: 'Delivery' }, { value: 'OTHER', label: 'Something else' }];

export const KIND: Record<CareKind, { name: string; when: string }> = {
  WARRANTY: { name: 'A warranty ends', when: 'before a warranty ends' },
  RENEWAL: { name: 'A subscription ends', when: 'before a subscription ends' },
  SERVICE: { name: 'Time for a service', when: 'after a sale' },
  REPEAT: { name: 'Time to buy again', when: 'after they last bought' },
  FEEDBACK: { name: 'Ask how it was', when: 'after a sale' },
  SOLVED: { name: 'Ask whether it was solved', when: 'after a ticket is solved' },
};
export const itemWords = (item: Pick<CareItem, 'state' | 'message'>): string => {
  if (item.state === 'SENT') return item.message?.answeredAt ? 'Answered' : item.message?.readAt ? 'Read' : item.message?.deliveredAt ? 'Delivered' : 'Sent';
  return { SENDING: 'Being sent', TASK: 'To do', DONE: 'Done', SKIPPED: 'Not sent' }[item.state];
};
