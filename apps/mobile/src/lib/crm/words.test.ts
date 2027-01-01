import { describe, expect, it } from 'vitest';
import { answerText, canDial, choosableStatuses, comesNext, leadFacts, money, shopOfRow, sourcesByHand, stageName, statusName, telLink } from './words';
import { doc, lead } from './fixtures';

describe('words of the CRM', () => {
  it('name a status, a source and a stage as the company does, and an unknown one by its key', () => {
    expect([statusName(doc(), 'contacted'), statusName(doc(), 'gone'), statusName(undefined, 'new'), statusName(doc(), null)]).toEqual(['Spoken to', 'gone', 'new', '']);
    expect(stageName(doc(), { pipelineKey: 'sales' }, 'quoted')).toBe('Quoted');
    expect(sourcesByHand(doc()).map((one) => one.key)).toEqual(['walk_in', 'referral']);
  });

  it('offer every other status that is on, closing ones last, and never that of a customer', () => {
    expect(choosableStatuses(doc(), 'contacted').map((one) => one.key)).toEqual(['new', 'nurturing', 'lost']);
    // A closed lead is opened again the same way.
    expect(choosableStatuses(doc(), 'lost').map((one) => one.key)).toEqual(['new', 'contacted', 'nurturing']);
  });

  it('say that nobody is called back after a no or a wrong number', () => {
    expect([comesNext(null), comesNext('NO_ANSWER'), comesNext('NOT_INTERESTED'), comesNext('WRONG_NUMBER')]).toEqual([true, true, false, false]);
  });

  it('name the shop of a row for somebody with several, also when it waits for one', () => {
    const [main, town] = [{ id: 's1', name: 'Main' }, { id: 's2', name: 'Town' }];
    expect([shopOfRow([main, town], town), shopOfRow([main, town], null), shopOfRow([main], main), shopOfRow([main], null)]).toEqual(['Town', 'No shop yet', '', '']);
  });

  it('dial digits only', () => {
    expect(telLink('+91 98000-00001 (shop)')).toBe('tel:+919800000001');
    expect([canDial('98000 00001'), canDial('ask at the shop'), canDial(null)]).toEqual([true, false, false]);
  });

  it('write answers as a person reads them', () => {
    expect([answerText(true), answerText(false), answerText(null), answerText('2027-01-15', 'date'), answerText(12)]).toEqual(['Yes', 'No', '', '15 Jan 2027', '12']);
    expect([money(null), money('')]).toEqual(['', '']);
    expect(money('5000')).toMatch(/5,000/);
  });
});

describe('the details of a lead', () => {
  const labels = (rows: { label: string }[]) => rows.map((one) => one.label);

  it('have only what is known', () => {
    expect(leadFacts(lead(), doc())).toEqual([{ label: 'Came from', value: 'Walk-in' }, { label: 'Shop', value: 'Main' }]);
    const full = lead({ organisation: 'Sri Traders', budget: '20000', neededBy: '2027-01-15', answers: { colour: 'Grey', fragile: true, decision_maker: 'The son', agent: 'u9' }, refs: { agent: { name: 'Meera' } } });
    expect(leadFacts(full, doc())).toEqual(expect.arrayContaining([{ label: 'Colour', value: 'Grey' }, { label: 'Fragile', value: 'Yes' }, { label: 'Who decides', value: 'The son' }, { label: 'Agent', value: 'Meera' }, { label: 'Needed by', value: '15 Jan 2027' }]));
  });

  it('name nothing that is hidden: not the field, not that it is missing', () => {
    // As the server sends it to a role that may not see the budget and the colour.
    const setup = doc();
    setup.fields = setup.fields.filter((one) => one.key !== 'colour');
    const shown = labels(leadFacts(lead({ budget: null, answers: { fragile: false } }), setup));
    expect(shown).not.toContain('Budget');
    expect(shown).not.toContain('Colour');
    expect(shown).toContain('Fragile');
  });
});
