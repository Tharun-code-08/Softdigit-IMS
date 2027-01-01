import type { Lead, Setup } from '@/lib/crm/types';

/** A made-up setup and lead for the tests beside this file. */
export const doc = (): Setup['document'] => ({
  statuses: [
    { key: 'new', name: 'New', kind: 'NEW', active: true },
    { key: 'contacted', name: 'Spoken to', kind: 'WORKING', active: true },
    { key: 'lost', name: 'Lost', kind: 'CLOSED', active: true },
    { key: 'nurturing', name: 'Nurturing', kind: 'WORKING', active: true },
    { key: 'old_one', name: 'Old one', kind: 'WORKING', active: false },
    { key: 'converted', name: 'Converted', kind: 'CONVERTED', active: true },
  ],
  sources: [
    { key: 'walk_in', name: 'Walk-in', active: true },
    { key: 'referral', name: 'Referral', active: true },
    { key: 'excel_import', name: 'Excel import', active: true },
    { key: 'fair', name: 'Fair', active: false },
  ],
  questions: [{ key: 'need', label: 'Need is clear' }, { key: 'budget', label: 'Budget given' }, { key: 'decision_maker', label: 'Who decides' }],
  fields: [
    { key: 'colour', label: 'Colour', type: 'text', active: true },
    { key: 'fragile', label: 'Fragile', type: 'yes_no', active: true },
    { key: 'agent', label: 'Agent', type: 'person', active: true },
    { key: 'gone', label: 'Gone', type: 'text', active: false },
  ],
  conversion: { askGstin: true },
  features: { deals: true, inbox: true, comments: true },
  pipelines: [
    {
      key: 'sales', name: 'Sales', active: true,
      stages: [
        { key: 'new', name: 'New', kind: 'OPEN', active: true },
        { key: 'quoted', name: 'Quoted', kind: 'OPEN', active: true },
        { key: 'won', name: 'Won', kind: 'WON', active: true },
        { key: 'lost', name: 'Lost', kind: 'LOST', active: true },
      ],
    },
  ],
  lostReasons: [{ key: 'price', name: 'Price too high', active: true }, { key: 'other', name: 'Other', active: false }],
});

export const lead = <T extends object>(more: T = {} as T): Lead & T => ({
  id: 'l1', name: 'Ravi', phone: '9800000001', email: null, city: null, organisation: null, gstin: null, customerId: null, need: '20 chairs', productGroup: null, quantity: null, budget: null, neededBy: null,
  answers: {}, statusKey: 'new', statusKind: 'NEW', closedReason: null, sourceKey: 'walk_in', owner: { id: 'u1', name: 'Priya' }, shop: { id: 's1', name: 'Main' }, nextFollowUpAt: null, createdAt: '2027-01-01T05:00:00.000Z',
  ...more,
});
