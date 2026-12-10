import { describe, expect, it } from 'vitest';
import {
  GENERATED_CATALOGUE_2027,
  cataloguePlan,
  formatCount,
  formatRupees,
  limitLines,
  parsePublicPlans,
  perMonthLine,
  supportLines,
  upgradeHighlights,
  yearlyLine,
} from './plan-catalogue';

const starter = () => cataloguePlan(GENERATED_CATALOGUE_2027, 'PRO');
const growth = () => cataloguePlan(GENERATED_CATALOGUE_2027, 'PLUS');

describe('the checked-in 2027 catalogue', () => {
  it('names the plans Trial, Starter and Growth under the ids TRIAL, PRO and PLUS', () => {
    expect(GENERATED_CATALOGUE_2027.plans.map((plan) => [plan.id, plan.name])).toEqual([['TRIAL', 'Trial'], ['PRO', 'Starter'], ['PLUS', 'Growth']]);
    expect(GENERATED_CATALOGUE_2027.billing).toEqual(['yearly']);
    expect(GENERATED_CATALOGUE_2027.trialDays).toBe(15);
  });

  it('states the limits the server enforces', () => {
    expect(limitLines(cataloguePlan(GENERATED_CATALOGUE_2027, 'TRIAL').limits)).toEqual(['2 users', '1 shop', '500 products', '1 integration']);
    expect(limitLines(starter().limits)).toEqual(['3 users', '3 shops', '10,000 products', '1 integration']);
    expect(limitLines(growth().limits)).toEqual(['6 users', '10 shops', '50,000 products', '3 integrations']);
  });

  it('promises neither priority support, uptime nor anything unlimited', () => {
    const text = JSON.stringify(GENERATED_CATALOGUE_2027);
    expect(text).not.toMatch(/priority support|uptime|\bSLA\b|unlimited/i);
  });
});

describe('price and support lines', () => {
  it('writes the monthly equivalent beside the yearly price, in Indian digit grouping', () => {
    expect(perMonthLine(starter())).toBe('₹2,500 a month, billed annually');
    expect(yearlyLine(starter())).toBe('₹30,000 a year + GST');
    expect(perMonthLine(growth())).toBe('₹5,000 a month, billed annually');
    expect(yearlyLine(growth())).toBe('₹60,000 a year + GST');
    expect(perMonthLine(cataloguePlan(GENERATED_CATALOGUE_2027, 'TRIAL'))).toBeNull();
  });

  it('lists the support promises of the paid plans and none for the trial', () => {
    expect(supportLines(starter().support)).toEqual(['Setup guidance included', '1 remote training session', 'Monday to Saturday, 10 am to 7 pm, by email and WhatsApp', 'First reply within 1 working day', 'Data migration as a paid service']);
    expect(supportLines(growth().support)).toContain('First reply within 4 working hours');
    expect(supportLines(null)).toEqual([]);
  });

  it('formats rupees whole when they are whole and with paise otherwise', () => {
    expect(formatRupees(3_000_000)).toBe('₹30,000');
    expect(formatRupees(12_34_567)).toBe('₹12,345.67');
    expect(formatRupees(54_000_00)).toBe('₹54,000');
    expect(formatCount(50000)).toBe('50,000');
  });
});

describe('upgrade highlights', () => {
  it('are written from the catalogue: the plan names and their limits, with none of today’s numbers', () => {
    const highlights = upgradeHighlights(GENERATED_CATALOGUE_2027);
    const text = highlights.map((item) => `${item.title} ${item.body}`).join(' | ');
    expect(text).toContain('Starter: room for a team');
    expect(text).toContain('Starter allows 3 users, 3 shops, 10,000 products, 1 integration');
    expect(text).toContain('Growth raises the limits to 6 users, 10 shops, 50,000 products, 3 integrations');
    expect(text).not.toMatch(/\bPro\b|\bPlus\b|unlimited|priority support/i);
  });
});

describe('parsePublicPlans', () => {
  const reply = { defaultVersion: '2027', catalogues: { legacy: { ...GENERATED_CATALOGUE_2027, version: 'legacy' }, '2027': GENERATED_CATALOGUE_2027 } };

  it('accepts a catalogue reply', () => {
    expect(parsePublicPlans(reply)?.defaultVersion).toBe('2027');
    expect(parsePublicPlans({ ...reply, defaultVersion: 'legacy' })?.defaultVersion).toBe('legacy');
  });

  it('reads anything else as no catalogue, never as 2027', () => {
    expect(parsePublicPlans(null)).toBeNull();
    expect(parsePublicPlans({ stage: 'PLAN', firstName: 'Asha' })).toBeNull();
    expect(parsePublicPlans({ ...reply, defaultVersion: 'other' })).toBeNull();
    expect(parsePublicPlans({ defaultVersion: '2027', catalogues: { '2027': GENERATED_CATALOGUE_2027 } })).toBeNull();
    expect(parsePublicPlans({ defaultVersion: '2027', catalogues: { legacy: { plans: [] }, '2027': GENERATED_CATALOGUE_2027 } })).toBeNull();
  });
});
