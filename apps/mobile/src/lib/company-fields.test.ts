import { describe, expect, it } from 'vitest';
import {
  companyProblems, companyRules, labelsOf, missingText, optionsFor, ownBody, ownProblems, refusalByLabel, refusalFor, shownAnswer, standardProblems, storedText, websiteOnly, type CompanyField, type CompanyRules,
} from './company-fields';

/** A module of GET /me/config as the server sends it. */
const config = (own: object[], more: object = {}) => ({ modules: { invoices: { usable: true, label: 'Invoices', config: { enabled: true, mandatoryFields: [], hiddenFields: [], customFields: own, ...more } } } }) as never;
const field = (fieldKey: string, fieldType: string, more: object = {}) => ({ fieldKey, label: fieldKey.charAt(0).toUpperCase() + fieldKey.slice(1), fieldType, required: false, searchable: false, sortOrder: 0, writable: true, ...more });
const GRADES = [{ value: 'a', label: 'Grade A' }, { value: 'b', label: 'Grade B' }, { value: 'z', label: 'Old grade', archived: true }];
const SIX = [
  field('note', 'text', { required: true, sortOrder: 2, validation: { maxLength: 5 } }),
  field('weight', 'number', { required: true, sortOrder: 1, validation: { min: 5, max: 10 } }),
  field('packed', 'date', { required: true }),
  field('fragile', 'boolean', { required: true }),
  field('grade', 'select', { required: true, options: GRADES }),
  field('marks', 'multiselect', { required: true, options: GRADES }),
];
const own = (fields: object[]): CompanyField[] => companyRules(config(fields), 'invoices').own;
const rules = (more: { mandatory?: string[]; hidden?: string[]; own?: CompanyField[] }): CompanyRules => ({ own: more.own ?? [], mandatory: new Set(more.mandatory), hidden: new Set(more.hidden) });

describe('the rules of a company', () => {
  it('come from the settings, in their order', () => {
    const found = companyRules(config(SIX, { mandatoryFields: ['dueDate'], hiddenFields: ['remarks'] }), 'invoices');
    expect(found.own.map(({ fieldKey }) => fieldKey)).toEqual(['packed', 'fragile', 'grade', 'marks', 'weight', 'note']);
    expect([found.mandatory.has('dueDate'), found.hidden.has('remarks')]).toEqual([true, true]);
  });

  it('are none when the settings have not loaded, or do not look as expected', () => {
    const none = { own: [], mandatory: new Set(), hidden: new Set() };
    for (const given of [undefined, null, {}, { modules: {} }, { modules: { invoices: { config: null } } }]) expect(companyRules(given as never, 'invoices')).toEqual(none);
    expect(companyRules(config(['x', null, { fieldKey: 'a' }, { fieldKey: 'b', fieldType: 'colour' }] as never, { mandatoryFields: 'dueDate', hiddenFields: [1, null] }), 'invoices')).toEqual(none);
  });
});

describe('a new record', () => {
  it('shows the default until somebody answers, and sends only answers', () => {
    const [weight] = own([field('weight', 'number', { defaultValue: 7 })]);
    expect([shownAnswer(weight, {}), shownAnswer(weight, { weight: '8' }), shownAnswer(weight, { weight: null })]).toEqual(['7', '8', undefined]);
    expect(ownBody([weight], {})).toEqual({});
    expect(ownBody([weight], { weight: '8' })).toEqual({ customFields: { weight: 8 } });
  });

  it('sends null for a default that was taken out, or the server would put it back', () => {
    expect(ownBody(own([field('weight', 'number', { defaultValue: 7 })]), { weight: '' })).toEqual({ customFields: { weight: null } });
    expect(ownBody(own([field('weight', 'number')]), { weight: '' })).toEqual({});
  });

  it('asks for each of the six kinds', () => {
    expect(ownProblems(own(SIX), {})).toEqual({ packed: 'Packed is required', fragile: 'Fragile is required', grade: 'Grade is required', marks: 'Marks is required', weight: 'Weight is required', note: 'Note is required' });
    const answers = { packed: '2026-12-31', fragile: false, grade: 'a', marks: ['a', 'b'], weight: '7.5', note: 'Box' };
    // No is an answer too.
    expect(ownProblems(own(SIX), answers)).toEqual({});
    expect(ownBody(own(SIX), answers)).toEqual({ customFields: { packed: '2026-12-31', fragile: false, grade: 'a', marks: ['a', 'b'], weight: 7.5, note: 'Box' } });
  });

  it('says what does not fit, in the words of the website', () => {
    const problems = ownProblems(own(SIX), { packed: 'soon', fragile: true, grade: 'z', marks: ['a', 'gone'], weight: '4', note: 'Too long' });
    expect(problems).toEqual({ packed: 'Choose a date', grade: 'Not an available option', marks: 'Not an available option', weight: 'Must be at least 5', note: 'Must be at most 5 characters' });
    expect(ownProblems(own([field('weight', 'number')]), { weight: 'seven' })).toEqual({ weight: 'Must be a number' });
  });

  it('leaves a pattern that this phone cannot read to the server', () => {
    expect(ownProblems(own([field('code', 'text', { validation: { pattern: '(' } })]), { code: 'x' })).toEqual({});
    expect(ownProblems(own([field('code', 'text', { validation: { pattern: '^A' } })]), { code: 'x' })).toEqual({ code: 'Does not match the required format' });
  });

  it('asks nobody for a field that they may not fill in, and never sends it', () => {
    const [grade] = own([field('grade', 'text', { required: true, writable: false })]);
    expect([ownProblems([grade], {}), ownBody([grade], { grade: 'x' })]).toEqual([{}, {}]);
  });
});

describe('a change', () => {
  it('sends only what is another value now', () => {
    const fields = own(SIX);
    const stored = { note: 'Box', weight: 7, grade: 'a', marks: ['a'] };
    expect(ownBody(fields, { note: 'Box', weight: '7', marks: ['a'] }, stored)).toEqual({});
    expect(ownBody(fields, { note: 'Bag', weight: '' }, stored)).toEqual({ customFields: { weight: null, note: 'Bag' } });
  });

  it('asks for a field that became required since, also when nobody touched it', () => {
    expect(ownProblems(own([field('grade', 'text', { required: true, defaultValue: 'A' })]), {}, null)).toEqual({ grade: 'Grade is required' });
  });

  it('keeps an option that was put away, where the record holds it', () => {
    const [grade] = own([field('grade', 'select', { options: GRADES })]);
    expect([optionsFor(grade).length, optionsFor(grade, { grade: 'z' }).length]).toEqual([2, 3]);
    expect(ownProblems([grade], { grade: 'z' }, { grade: 'z' })).toEqual({});
    expect(storedText(grade, { grade: 'z' })).toBe('Old grade');
  });
});

describe('the standard fields', () => {
  it('are asked for where the company does, but never when they are hidden', () => {
    const asked = rules({ mandatory: ['dueDate', 'remarks'], hidden: ['remarks'] });
    expect(standardProblems(asked, 'invoices', { remarks: '' })).toEqual({ dueDate: 'Due date is required' });
    expect(standardProblems(asked, 'invoices', {}, { isChange: true })).toEqual({});
    expect(standardProblems(asked, 'invoices', { dueDate: null }, { isChange: true })).toEqual({ dueDate: 'Due date is required' });
    expect(standardProblems(rules({ mandatory: ['expectedDate'] }), 'sales', {})).toEqual({ expectedDate: 'Delivery date is required' });
  });

  it('are found line by line where they stand on the lines', () => {
    const asked = rules({ mandatory: ['lineCategory'] });
    expect(standardProblems(asked, 'purchase-orders', { items: [{ lineCategory: 'Food' }, { lineCategory: ' ' }] })).toEqual({ 'items.1.lineCategory': 'Line category is required' });
  });

  it('send a company to the website for what the phone has no input for', () => {
    expect(websiteOnly(rules({ mandatory: ['contractId'] }), 'purchase-orders')).toMatch(/needs a contract/);
    expect(websiteOnly(rules({ mandatory: ['rfqId'] }), 'purchase-orders')).toMatch(/needs a quote request/);
    expect(websiteOnly(rules({ mandatory: ['rfqId'], hidden: ['rfqId'] }), 'purchase-orders')).toBeNull();
    expect(websiteOnly(rules({ mandatory: ['contractId'] }), 'invoices')).toBeNull();
  });
});

describe('a refusal of the server', () => {
  const asked = rules({ own: own([field('grade', 'text')]) });

  it('is said with the labels of the form', () => {
    expect(refusalByLabel({
      dueDate: 'dueDate is required in Invoices', 'items.2.lineCategory': 'lineCategory is required for every line in Purchase Orders', 'customFields.grade': 'Must be a number', customerId: 'Choose a customer',
    }, asked)).toEqual({ dueDate: 'Due date is required', 'items.2.lineCategory': 'Line category is required', 'customFields.grade': 'Grade: must be a number', customerId: 'Choose a customer' });
    expect(refusalByLabel({ 'customFields.grade': 'Grade is required' }, asked)).toEqual({ 'customFields.grade': 'Grade is required' });
  });

  it('leaves the words to the fields, and says when this person does not get to see one of them', () => {
    const refusal = (fields: Record<string, string>, code = 'CUSTOM_FIELDS_INVALID') => ({ message: 'Invalid custom field values: x', status: 422, code, fields, noAnswer: false });
    expect(refusalFor(refusal({ 'customFields.grade': 'Must be a number' }), asked)).toMatchObject({ message: 'Your company asks for more here.', fields: { 'customFields.grade': 'Grade: must be a number' } });
    expect(refusalFor(refusal({ 'customFields.secret': 'Secret is required' }), asked).message).toBe('Your company asks for more here. Your role cannot see this field. Ask whoever set it up.');
    const other = refusal({ dueDate: 'Too early' }, 'VALIDATION_FAILED');
    expect(refusalFor(other, asked)).toBe(other);
  });
});

it('finds everything at once, by the names of the form', () => {
  const asked = rules({ mandatory: ['lineCategory', 'remarks'], own: own([field('grade', 'text', { required: true })]) });
  const sent = { items: [{ lineCategory: '' }] };
  expect(companyProblems(asked, 'purchase-orders', sent, { own: {}, names: { items: 'lines' } })).toEqual({ 'lines.0.lineCategory': 'Line category is required', remarks: 'Remarks is required', 'own.grade': 'Grade is required' });
  // On a change only what is sent counts of the standard ones, and every required one of the company's own.
  expect(companyProblems(asked, 'purchase-orders', {}, { own: {}, stored: { grade: 'A' } })).toEqual({});
});

it('names what is missing as the website does', () => {
  expect([missingText([]), missingText(['Due date']), missingText(['Due date', 'Grade'])]).toEqual([null, 'Fill in the required field: Due date', 'Fill in the required fields: Due date, Grade']);
  expect(labelsOf(own(SIX), { note: 'x', grade: 'y' })).toEqual(['Grade', 'Note']);
});

it('shows a saved value in words', () => {
  const [packed, fragile, , marks, weight] = own(SIX);
  expect([storedText(packed, { packed: '2026-12-31' }), storedText(fragile, { fragile: false }), storedText(marks, { marks: ['a', 'gone'] }), storedText(weight, { weight: 7 }), storedText(weight, null)]).toEqual(['31 Dec 2026', 'No', 'Grade A, gone', '7', '']);
});
