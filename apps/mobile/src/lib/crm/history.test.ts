import { describe, expect, it } from 'vitest';
import { doc } from './fixtures';
import { dealHistory, historyOf, nextFollowUp, valueText } from './history';
import type { Activity, DealEvent, LeadEvent } from './types';
import { whenText } from './when';

const AT = '2027-01-02T09:00:00.000Z';
const event = (type: string, data: Record<string, unknown> | null = null, more: Partial<LeadEvent> = {}): LeadEvent => ({ kind: 'EVENT', id: type, type, at: AT, by: 'Priya', fromStatusKey: null, toStatusKey: null, rule: null, undone: false, data, ...more });
const activity = (type: string, more: Partial<Activity> = {}): Activity => ({ kind: 'ACTIVITY', id: `${type}-${more.dueAt ?? ''}`, type, at: AT, by: 'Priya', outcome: null, body: null, dueAt: null, doneAt: null, ...more });
const line = (one: LeadEvent | Activity) => {
  const [{ title, text }] = historyOf([one], doc());
  return [title, text];
};

describe('the history of a lead', () => {
  it('tells of calls, notes and follow-ups', () => {
    expect(line(activity('CALL', { outcome: 'WANTS_PRICE', body: 'For 20 chairs' }))).toEqual(['Call answered', 'Wants a price. For 20 chairs']);
    expect(line(activity('CALL', { outcome: 'NO_ANSWER' }))).toEqual(['Call, no answer', '']);
    expect(line(activity('NOTE', { body: 'Two shops' }))).toEqual(['Note', 'Two shops']);
    expect(line(activity('FOLLOW_UP', { dueAt: AT, body: 'Send the price' }))).toEqual(['Follow-up planned', `${whenText(AT)}. Send the price`]);
  });

  it('shows what a detail was and what it is now', () => {
    const changes = [{ field: 'need', from: '10 chairs', to: '20 chairs' }, { field: 'neededBy', from: null, to: '2027-01-15' }, { field: 'colour', from: 'Red', to: null }, { field: 'fragile', from: false, to: true }];
    expect(line(event('CHANGED', { fields: 'need, neededBy, colour, fragile', changes }))).toEqual(['Details changed', 'Need: 10 chairs → 20 chairs\nNeeded by: empty → 15 Jan 2027\nColour: Red → empty\nFragile: no → yes']);
    // Written before old and new values were kept.
    expect(line(event('CHANGED', { fields: 'need, budget' }))).toEqual(['Details changed', 'need, budget']);
    expect(valueText('20000', 'money')).toMatch(/20,000/);
  });

  it('shows from which status to which, and why', () => {
    expect(line(event('STATUS', { reason: 'Bought elsewhere' }, { fromStatusKey: 'contacted', toStatusKey: 'lost' }))).toEqual(['Status: Lost', 'Before: Spoken to. Bought elsewhere']);
    expect(line(event('OWNER', { to: 'Arun', from: 'Priya' }, { rule: 'Rule 2' }))).toEqual(['Given to Arun', "Before: Priya. By the shop's rule 2"]);
  });

  it('tells of meetings and visits', () => {
    expect(line(event('MEETING', { what: 'HELD', title: 'Look at wood', outcome: 'Wants teak' }))).toEqual(['Meeting took place: Look at wood', 'Wants teak']);
    expect(line(event('VISIT', { met: false, outcome: 'Shop was closed' }))).toEqual(['Visited, and met nobody', 'Shop was closed']);
  });

  it('has words for a kind it does not know', () => {
    expect(line(event('SOMETHING_NEW'))).toEqual(['Changed', '']);
  });

  it('finds the next follow-up: the first that is open', () => {
    const [late, soon, done] = [activity('FOLLOW_UP', { dueAt: '2027-01-01T09:00:00.000Z' }), activity('FOLLOW_UP', { dueAt: '2027-01-05T09:00:00.000Z' }), activity('FOLLOW_UP', { dueAt: '2026-12-01T09:00:00.000Z', doneAt: AT })];
    expect(nextFollowUp([soon, done, late, event('CREATED')])?.dueAt).toBe(late.dueAt);
    expect(nextFollowUp([done])).toBeNull();
  });
});

describe('the history of a deal', () => {
  const of = (type: string, data: DealEvent['data'] = {}, more: Partial<DealEvent> = {}): DealEvent => ({ id: type, type, stageName: 'Quoted', fromStageKey: null, data, actor: 'Priya', createdAt: AT, ...more });
  const said = (one: DealEvent) => {
    const [{ title, text }] = dealHistory([one], { pipelineKey: 'sales' }, doc());
    return [title, text];
  };

  it('is newest first, with the stage before and the reason of a loss', () => {
    expect(dealHistory([of('CREATED'), of('STAGE')], { pipelineKey: 'sales' }, doc()).map((one) => one.id)).toEqual(['STAGE', 'CREATED']);
    expect(said(of('STAGE', { lostReason: 'price' }, { stageName: 'Lost', fromStageKey: 'quoted' }))).toEqual(['Moved to Lost', 'Before: Quoted. Price too high']);
  });

  it('shows changed values, who it was given to and an approval', () => {
    expect(said(of('CHANGED', { fields: 'expectedOn', changes: [{ field: 'expectedOn', from: '2027-01-10', to: '2027-01-20' }] }))).toEqual(['Deal changed', 'Expected date: 10 Jan 2027 → 20 Jan 2027']);
    expect(said(of('CHANGED', { owner: 'Arun', ownerFrom: 'Priya' }))).toEqual(['Given to Arun', 'Before: Priya']);
    expect(said(of('APPROVAL', { state: 'asked', to: 'Won', approver: 'The Owner' }))).toEqual(['Asked to move it to Won', 'The Owner decides']);
  });
});
