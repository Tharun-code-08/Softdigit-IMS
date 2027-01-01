import { describe, expect, it } from 'vitest';
import { setupFixture, SHOPS } from '@/test/crm-setup-fixture';
import {
  answerKeys,
  changedParts,
  editedRule,
  editedSetup,
  editsAfterSave,
  inWords,
  keyFromName,
  moved,
  nameProblem,
  packName,
  peopleOf,
  qualifiedInWords,
  ruleConditions,
  ruleId,
  rulePeople,
  ruleReceivers,
  sameValue,
  sampleToSend,
  setupProblems,
  withLiveEntries,
} from './crm-setup-editing';
import type { CrmRule } from './crm-setup-api';

const rule = (over: Partial<CrmRule> = {}): CrmRule => ({ shopIds: [], cities: [], productGroups: [], userIds: ['priya'], ...over });

describe('keys', () => {
  it('makes a key the API takes from any name', () => {
    expect(keyFromName('Trade fair 2027', [], 'source')).toBe('trade_fair_2027');
    expect(keyFromName('  Café & Bar  ', [], 'source')).toBe('cafe_bar');
    expect(keyFromName('2nd call', [], 'source')).toBe('source_2nd_call');
    expect(keyFromName('வாட்ஸ்அப்', [], 'source')).toBe('source');
    for (const name of ['x'.repeat(80), 'A b'.repeat(30), '9', '_', '!!']) expect(keyFromName(name, [], 'field')).toMatch(/^[a-z][a-z0-9_]{0,39}$/);
  });

  it('never gives a taken key, also when the name fills it', () => {
    expect(keyFromName('Walk-in', ['walk_in', 'walk_in_2'], 'source')).toBe('walk_in_3');
    const long = 'a'.repeat(40);
    expect(keyFromName(long, [long], 'source')).toBe(`${'a'.repeat(38)}_2`);
  });

  it('shares one set of keys between questions and fields, with the built-in ones', () => {
    const setup = setupFixture({ fields: [{ key: 'wood', label: 'Wood', type: 'text', choices: [], active: true }] });
    expect(keyFromName('Wood', answerKeys(setup), 'question')).toBe('wood_2');
    expect(keyFromName('Budget', answerKeys(setup), 'field')).toBe('budget_2');
  });

  it('says why a name cannot be added', () => {
    expect(nameProblem('  ', [])).toBe('Type a name first.');
    expect(nameProblem(' walk-IN ', ['Walk-in'])).toBe('There is already one with this name.');
    expect(nameProblem('Radio', ['Walk-in'])).toBeNull();
  });
});

describe('moving', () => {
  it('swaps with the neighbour and stops at the ends', () => {
    const rows = ['a', 'b', 'c'];
    expect(moved(rows, 1, -1)).toEqual(['b', 'a', 'c']);
    expect(moved(rows, 1, 1)).toEqual(['a', 'c', 'b']);
    expect(moved(rows, 0, -1)).toBe(rows);
    expect(moved(rows, 2, 1)).toBe(rows);
  });

  it('knows a rule again after it was edited, without writing anything into it', () => {
    const [one, two] = [rule(), rule()];
    expect(ruleId(one)).not.toBe(ruleId(two));
    const next = editedRule(one, { cities: ['Madurai'] });
    expect(ruleId(next)).toBe(ruleId(one));
    expect(Object.keys(next).sort()).toEqual(['cities', 'productGroups', 'shopIds', 'userIds']);
  });
});

describe('comparing', () => {
  it('ignores the order of object keys and keeps the order of lists', () => {
    expect(sameValue({ a: 1, b: [{ c: 2, d: 3 }] }, { b: [{ d: 3, c: 2 }], a: 1 })).toBe(true);
    expect(sameValue([1, 2], [2, 1])).toBe(false);
    expect(sameValue({ a: 1 }, { a: 1, b: undefined })).toBe(false);
    expect(sameValue([], {})).toBe(false);
  });

  it('names the parts that differ; rights in another order are the same rights', () => {
    const live = setupFixture();
    expect(changedParts({ ...live, ownerMay: [...live.ownerMay].reverse() }, live)).toEqual([]);
    expect(changedParts({ ...live, shopSeesAll: true, statuses: moved(live.statuses, 5, 1) }, live)).toEqual(['statuses', 'shopSeesAll']);
  });

  it('adds what went live after the draft was made, with its live kind and type', () => {
    const old = setupFixture({
      statuses: [...setupFixture().statuses, { key: 'visit', name: 'Visit', kind: 'CLOSED', active: true }],
      sources: setupFixture().sources.map((one) => ({ ...one, name: `${one.name}!` })),
    });
    const live = setupFixture({
      statuses: [...setupFixture().statuses, { key: 'visit', name: 'Visited', kind: 'WORKING', active: true }],
      sources: [...setupFixture().sources, { key: 'radio', name: 'Radio', active: true }],
      fields: [{ key: 'wood', label: 'Wood', type: 'choice', choices: ['Teak'], active: true }],
    });
    const next = withLiveEntries(old, live);
    expect(next.sources.map((one) => one.name)).toEqual([...old.sources.map((one) => one.name), 'Radio']);
    expect(next.fields).toEqual(live.fields);
    expect(next.statuses.at(-1)).toEqual({ key: 'visit', name: 'Visit', kind: 'WORKING', active: true });
  });

  it('puts edits on top of what is saved, and keeps what was typed while a save ran', () => {
    const live = setupFixture();
    const sources = live.sources.map((one) => ({ ...one, active: true }));
    expect(editedSetup(live, { sources, shopSeesAll: true }, live)).toMatchObject({ sources, shopSeesAll: true, pack: 'retail_starter' });
    const sent = { sources, shopSeesAll: true };
    expect(editsAfterSave(sent, sent)).toEqual({});
    const typed = [...sources];
    expect(editsAfterSave({ ...sent, sources: typed }, sent)).toEqual({ sources: typed });
  });
});

describe('in words', () => {
  it('says when a lead is qualified', () => {
    expect(qualifiedInWords(setupFixture().questions)).toBe('In words: a lead is qualified when we know the need, the budget and the delivery date.');
    expect(qualifiedInWords([{ key: 'need', label: 'Need is clear', needed: true }, { key: 'decision_maker', label: 'Who decides', needed: true }])).toBe(
      'In words: a lead is qualified when we know the need and the answer to "Who decides".',
    );
    expect(inWords([])).toBe('');
    expect(packName('retail_starter')).toBe('Retail starter');
  });

  it('says what a rule does', () => {
    expect(ruleConditions(rule(), SHOPS)).toBe('Every lead');
    expect(ruleConditions(rule({ shopIds: ['chennai'], cities: ['Madurai', 'Trichy'] }), SHOPS)).toBe('Shop is Chennai branch, and city is Madurai or Trichy');
    expect(ruleConditions(rule({ shopIds: ['gone'] }), SHOPS)).toBe('Shop is a closed shop');
    expect(ruleConditions(rule({ sources: ['referral', 'gone'], cities: ['Madurai'] }), SHOPS, setupFixture().sources)).toBe('Source is Referral or gone, and city is Madurai');
    expect(ruleConditions(rule({ sources: [] }), SHOPS)).toBe('Every lead');
    expect(ruleReceivers(rule({ userIds: ['priya', 'arun'] }), SHOPS)).toBe('Priya S and Arun M, in turn');
    expect(ruleReceivers(rule({ userIds: ['gone'] }), SHOPS)).toBe('somebody who left');
    expect(ruleReceivers(rule({ userIds: [] }), SHOPS)).toBe('Nobody chosen yet');
  });
});

describe('people of a rule', () => {
  it('offers only people of its shops, each once', () => {
    expect(peopleOf(SHOPS).map((one) => one.name)).toEqual(['Arun M', 'Karthik R', 'Priya S']);
    expect(peopleOf(SHOPS, ['madurai']).map((one) => one.name)).toEqual(['Karthik R', 'Priya S']);
  });

  it('marks who left and who works elsewhere', () => {
    expect(rulePeople(rule({ shopIds: ['madurai'], userIds: ['priya', 'arun', 'gone'] }), SHOPS)).toEqual([
      { id: 'priya', name: 'Priya S', fits: true },
      { id: 'arun', name: 'Arun M', fits: false },
      { id: 'gone', name: null, fits: false },
    ]);
  });
});

describe('checks before saving', () => {
  it('finds nothing wrong with the starter pack', () => {
    expect(setupProblems(setupFixture(), SHOPS)).toEqual([]);
  });

  it('says what the API would refuse', () => {
    const start = setupFixture();
    const problems = setupProblems(
      {
        ...start,
        sources: start.sources.map((one) => ({ ...one, active: false })),
        statuses: start.statuses.map((one) => (one.kind === 'CLOSED' ? { ...one, active: false } : one)),
        fields: [{ key: 'wood', label: 'Wood', type: 'choice', choices: [], active: true }, { key: 'size', label: ' ', type: 'text', choices: [], active: true }],
        assignment: [rule({ userIds: [] }), rule({ userIds: ['gone'] })],
      },
      SHOPS,
    );
    expect(problems).toEqual([
      { part: 'sources', message: 'Keep at least one source on.' },
      { part: 'statuses', message: 'Keep at least one status on that closes a lead.' },
      { part: 'fields', message: 'Give every field a name.' },
      { part: 'fields', message: 'Give "Wood" at least one choice.' },
      { part: 'assignment', message: 'Rule 1: choose who receives the lead.' },
      { part: 'assignment', message: 'Rule 2 names somebody who cannot work leads any more. Remove them.' },
    ]);
  });

  it('leaves empty values out of a sample lead', () => {
    const sample = { shopId: '', city: ' Chennai ', productGroup: '', need: '20 chairs', budget: '', neededBy: '', answers: {} };
    expect(sampleToSend(sample, setupFixture().questions)).toEqual({ city: 'Chennai', need: '20 chairs' });
    expect(sampleToSend({ ...sample, source: 'referral' }, setupFixture().questions)).toMatchObject({ source: 'referral' });
  });

  it('sends answers only to the questions that are needed and have no box of their own', () => {
    const questions = [...setupFixture().questions, { key: 'room', label: 'Which room', needed: true }, { key: 'floor', label: 'Which floor', needed: true }];
    const sample = { shopId: '', city: '', productGroup: '', need: 'Sofa', budget: '', neededBy: '', answers: { room: ' Hall ', floor: ' ', decision_maker: 'Meena' } };
    expect(sampleToSend(sample, questions)).toEqual({ need: 'Sofa', answers: { room: 'Hall' } });
  });

  it('finds a key used twice and a customer group that is gone', () => {
    const start = setupFixture();
    const setup = { ...start, fields: [{ key: 'decision_maker', label: 'Decider', type: 'text' as const, choices: [], active: true }], conversion: { ...start.conversion, customerGroupId: 'g1' } };
    expect(setupProblems(setup, SHOPS, []).map((one) => one.part)).toEqual(['fields', 'conversion']);
    expect(setupProblems({ ...setup, fields: [] }, SHOPS, [{ id: 'g1', name: 'Retail customers' }])).toEqual([]);
  });
});
