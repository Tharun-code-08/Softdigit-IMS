import { STARTER_SETUP } from './crm-setup.schema';
import { changesBetween } from './setup-changes';

describe('what a draft changes', () => {
  it('says nothing about the same setup, in whatever order the database keeps it', () => {
    const turned = { ...STARTER_SETUP, conversion: Object.fromEntries(Object.entries(STARTER_SETUP.conversion).reverse()) as typeof STARTER_SETUP.conversion, ownerMay: [...STARTER_SETUP.ownerMay].reverse(), ai: { ...STARTER_SETUP.ai, marks: Object.fromEntries(Object.entries(STARTER_SETUP.ai.marks).reverse()) as typeof STARTER_SETUP.ai.marks } };
    expect(changesBetween(STARTER_SETUP, turned)).toEqual([]);
  });
  it('speaks in names', () => {
    const draft = { ...STARTER_SETUP, assignment: [{ shopIds: ['s1'], cities: [], productGroups: [], userIds: ['u1', 'u2'] }] };
    expect(changesBetween(STARTER_SETUP, draft, new Map([['s1', 'Chennai'], ['u1', 'Priya'], ['u2', 'Arun']]))).toEqual([{ question: 'Who receives which lead?', live: 'Nothing', draft: '1. Chennai to Priya and Arun, in turn' }]);
  });
});
