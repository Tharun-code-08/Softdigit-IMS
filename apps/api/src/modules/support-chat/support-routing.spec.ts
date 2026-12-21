import { SupportPriority } from '@prisma/client';
import { pickTeam, type RouteInput } from './support-routing.service';

const TEAMS = [
  { id: 't-billing', key: 'billing', name: 'Billing support', isActive: true, isDefault: false },
  { id: 't-technical', key: 'technical', name: 'Technical support', isActive: true, isDefault: false },
  { id: 't-product', key: 'product', name: 'Product support', isActive: true, isDefault: true },
  { id: 't-account', key: 'account', name: 'Account support', isActive: true, isDefault: false },
  { id: 't-off', key: 'off', name: 'Turned off', isActive: false, isDefault: true },
];

/** The shapes the service passes on from the routing rule table: rules in evaluation order. */
type Rule = { id: string; sortOrder: number; matchCategory: string | null; matchKeywords: string[]; priorityFloor: SupportPriority | null; teamId: string };

const rule = (over: Partial<Rule>): Rule => ({ id: 'r', sortOrder: 100, matchCategory: null, matchKeywords: [], priorityFloor: null, teamId: 't-product', ...over });

const ask = (over: Partial<RouteInput>): RouteInput => ({ category: null, reason: 'Something is wrong', ...over });

describe('pickTeam', () => {
  it('matches the first active rule in evaluation order', () => {
    const out = pickTeam([rule({ sortOrder: 20, matchCategory: 'bug', teamId: 't-technical', id: 'b' }), rule({ sortOrder: 10, teamId: 't-product', id: 'a' })], TEAMS, ask({ category: 'bug' }));
    expect(out.team?.key).toBe('product');
    expect(out.ruleId).toBe('a');
  });

  it('uses the category to pick, and a keyword rule over a catch-all at the same order', () => {
    const out = pickTeam(
      [rule({ sortOrder: 10, matchKeywords: ['refund'], teamId: 't-billing', id: 'a2-keywords' }), rule({ sortOrder: 10, teamId: 't-technical', id: 'z9-catch-all' })],
      TEAMS,
      ask({ reason: 'Please refund my last payment', category: 'bug' }),
    );
    expect(out.team?.key).toBe('billing');
  });

  it('skips a rule whose keywords do not appear in the reason', () => {
    const out = pickTeam(
      [rule({ sortOrder: 10, matchKeywords: ['refund'], teamId: 't-billing' }), rule({ sortOrder: 20, teamId: 't-product', id: 'later' })],
      TEAMS,
      ask({ reason: 'The stock number is wrong' }),
    );
    expect(out.team?.key).toBe('product');
    expect(out.ruleId).toBe('later');
  });

  it('matches keywords case-insensitively and inside a sentence', () => {
    const out = pickTeam([rule({ matchKeywords: ['PAYMENT FAILED'], teamId: 't-billing' })], TEAMS, ask({ reason: 'My payment failed twice today' }));
    expect(out.team?.key).toBe('billing');
  });

  it('raises the priority to the rule floor, never lower', () => {
    expect(pickTeam([rule({ priorityFloor: 'URGENT' })], TEAMS, ask({ priority: SupportPriority.LOW })).priority).toBe(SupportPriority.URGENT);
    expect(pickTeam([rule({ priorityFloor: 'HIGH' })], TEAMS, ask({ priority: SupportPriority.URGENT })).priority).toBe(SupportPriority.URGENT);
    expect(pickTeam([rule({ priorityFloor: null })], TEAMS, ask({ priority: SupportPriority.LOW })).priority).toBe(SupportPriority.LOW);
  });

  it('skips rules whose team is inactive', () => {
    const out = pickTeam([rule({ teamId: 't-off', id: 'off' }), rule({ sortOrder: 20, teamId: 't-product', id: 'on' })], TEAMS, ask({}));
    expect(out.ruleId).toBe('on');
  });

  it('falls back to the default active team when no rule matches', () => {
    const out = pickTeam([], TEAMS, ask({}));
    expect(out.team?.key).toBe('product');
    expect(out.ruleId).toBeNull();
  });

  it('gives the requested priority with no rules, and no team when nothing active is left', () => {
    const empty = pickTeam([], [], ask({ priority: SupportPriority.HIGH }));
    expect(empty.team).toBeNull();
    expect(empty.priority).toBe(SupportPriority.HIGH);
  });

  it('treats a blank category as no category: a category rule does not match it', () => {
    const out = pickTeam([rule({ matchCategory: 'billing', teamId: 't-billing' })], TEAMS, ask({ category: '  ', reason: 'refund please' }));
    expect(out.team?.key).toBe('product');
  });
});
