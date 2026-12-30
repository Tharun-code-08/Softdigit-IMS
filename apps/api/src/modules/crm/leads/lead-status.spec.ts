import { CrmStatusKind } from '@prisma/client';
import { STARTER_SETUP, crmSetupSchema, lostKeys } from '../setup/crm-setup.schema';
import { isQualified, openQuestions, statusAfter } from './lead-status';

const at = (statusKey: string, statusKind: CrmStatusKind = CrmStatusKind.WORKING) => ({ statusKey, statusKind });

describe('the status of a lead follows facts', () => {
  it('moves forward', () => {
    expect(statusAfter('given', at('new', 'NEW'))).toBe('assigned');
    expect(statusAfter('tried', at('new', 'NEW'))).toBe('attempting');
    expect(statusAfter('answered', at('attempting'))).toBe('contacted');
    expect(statusAfter('qualified', at('contacted'))).toBe('qualified');
    expect(statusAfter('converted', at('qualified', 'QUALIFIED'))).toBe('converted');
  });

  it('never moves back: a new owner of a contacted lead changes the owner only', () => {
    expect(statusAfter('given', at('contacted'))).toBeNull();
    expect(statusAfter('tried', at('contacted'))).toBeNull();
    expect(statusAfter('answered', at('qualified', 'QUALIFIED'))).toBeNull();
  });

  it('leaves a status of the shop alone until the lead is qualified or converted', () => {
    expect(statusAfter('tried', at('nurturing'))).toBeNull();
    expect(statusAfter('answered', at('nurturing'))).toBeNull();
    expect(statusAfter('qualified', at('nurturing'))).toBe('qualified');
  });

  it('a closed lead opens by a person only; a customer that was made converts it', () => {
    for (const fact of ['given', 'tried', 'answered', 'qualified'] as const) expect(statusAfter(fact, at('lost', 'CLOSED'))).toBeNull();
    expect(statusAfter('converted', at('lost', 'CLOSED'))).toBe('converted');
    expect(statusAfter('converted', at('converted', 'CONVERTED'))).toBeNull();
  });
});

describe('when a lead is qualified', () => {
  const lead = { need: '20 chairs', budget: '75000', neededBy: null as Date | null, answers: {} };
  it('needs every answer the setup asks for', () => {
    expect(isQualified(STARTER_SETUP, lead)).toBe(false);
    expect(openQuestions(STARTER_SETUP, lead).filter((one) => one.needed && !one.answered).map((one) => one.key)).toEqual(['needed_by']);
    expect(isQualified(STARTER_SETUP, { ...lead, neededBy: new Date() })).toBe(true);
    expect(isQualified(STARTER_SETUP, { ...lead, need: '  ', neededBy: new Date() })).toBe(false);
  });
});

describe('the setup document', () => {
  it('accepts the starter pack', () => expect(crmSetupSchema.safeParse(STARTER_SETUP).success).toBe(true));
  it('keeps the statuses the program sets, but allows other names', () => {
    const rename = { ...STARTER_SETUP, statuses: STARTER_SETUP.statuses.map((one) => (one.key === 'contacted' ? { ...one, name: 'Spoken to' } : one)) };
    expect(crmSetupSchema.safeParse(rename).success).toBe(true);
    const off = { ...STARTER_SETUP, statuses: STARTER_SETUP.statuses.map((one) => (one.key === 'contacted' ? { ...one, active: false } : one)) };
    expect(crmSetupSchema.safeParse(off).success).toBe(false);
  });
  it('tells which keys a new version would lose', () => {
    expect(lostKeys(STARTER_SETUP, { ...STARTER_SETUP, sources: STARTER_SETUP.sources.slice(1) })).toEqual(['sources: walk_in']);
  });
});
