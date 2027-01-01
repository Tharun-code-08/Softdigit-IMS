import type { CareItem, CareKind } from './hooks';

export const KIND: Record<CareKind, { name: string; when: string }> = {
  WARRANTY: { name: 'A warranty ends', when: 'before a warranty ends' },
  RENEWAL: { name: 'A subscription ends', when: 'before a subscription ends' },
  SERVICE: { name: 'Time for a service', when: 'after a sale' },
  REPEAT: { name: 'Time to buy again', when: 'after they last bought' },
  BIRTHDAY: { name: 'A birthday', when: 'before a birthday' },
  FEEDBACK: { name: 'Ask how it was', when: 'after a sale' },
  SOLVED: { name: 'Ask whether it was solved', when: 'after a ticket is solved' },
};
export const itemWords = (item: Pick<CareItem, 'state' | 'message'>): string => {
  if (item.state === 'SENT') return item.message?.answeredAt ? 'Answered' : item.message?.readAt ? 'Read' : item.message?.deliveredAt ? 'Delivered' : 'Sent';
  return { SENDING: 'Being sent', TASK: 'To do', DONE: 'Done', SKIPPED: 'Not sent' }[item.state];
};
