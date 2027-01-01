/** The names of what the CRM keeps in the memory of the app. None of it is written to the phone (lib/persisted-keys). */
export const crmKeys = {
  all: ['crm'] as const,
  setup: ['crm', 'setup'] as const,
  myDay: ['crm', 'my-day'] as const,
  leads: ['crm', 'leads'] as const,
  lead: (id: string) => ['crm', 'lead', id] as const,
  check: (asked: object) => ['crm', 'check', asked] as const,
  customers: (leadId: string) => ['crm', 'customers', leadId] as const,
  dealsOf: (leadId: string) => ['crm', 'deals-of', leadId] as const,
  deals: ['crm', 'deals'] as const,
  deal: (id: string) => ['crm', 'deal', id] as const,
  tasks: ['crm', 'tasks'] as const,
  staff: (shopId: string) => ['crm', 'staff', shopId] as const,
  comments: (kind: string, id: string) => ['crm', 'comments', kind, id] as const,
  chats: ['crm', 'chats'] as const,
  chatCounts: ['crm', 'chat-counts'] as const,
  chat: (id: string) => ['crm', 'chat', id] as const,
  quickReplies: ['crm', 'quick-replies'] as const,
  templates: ['crm', 'templates'] as const,
};
/** What is looked at on the way, also without a signal: it stays in the memory for a day, and everything else of the CRM as long as a list (lib/query-client). */
export const CRM_ON_THE_WAY = [crmKeys.setup, crmKeys.myDay, crmKeys.leads, ['crm', 'lead'], ['crm', 'deals-of'], crmKeys.deals, ['crm', 'deal']] as const;
/** What is not sent yet. Not below `crm`, so reading everything of the CRM again does not go round in a circle. */
export const UNSENT_KEY = ['crm-unsent'] as const;
