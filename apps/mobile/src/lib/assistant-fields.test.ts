import { describe, expect, it } from 'vitest';
import { afterListEdit, fieldKey, fieldProblem, fieldsReady, fieldValuesBody, mergeMissing, stillAsked, type HeldField, type ListFacts, type MissingField } from './assistant-fields';

const field = (over: Partial<MissingField> = {}): MissingField => ({ module: 'suppliers', record: 'supplier', key: 'region', label: 'Region', type: 'text', records: 1, ...over });
const held = (over: Partial<MissingField>, value?: HeldField['value']): HeldField => ({ field: field(over), ...(value === undefined ? {} : { value }) });

describe('required fields on a draft', () => {
  it('keeps what was answered when the server asks again, and drops an old complaint', () => {
    const first = mergeMissing([], [field({ message: 'Too short' }), field({ key: 'grade', label: 'Grade' })]);
    first[0].value = 'South';
    const next = mergeMissing(first, [field({ key: 'grade', label: 'Grade', message: 'Pick one' })]);
    expect(next.map((entry) => [entry.field.key, entry.value, entry.field.message])).toEqual([
      ['region', 'South', undefined],
      ['grade', undefined, 'Pick one'],
    ]);
  });

  it('asks for each line of a list on its own', () => {
    const lines = mergeMissing([], [field({ module: 'products', key: 'hsnCode', line: 1 }), field({ module: 'products', key: 'hsnCode', line: 2 })]);
    expect(new Set(lines.map((entry) => fieldKey(entry.field))).size).toBe(2);
    const list = (over: Partial<ListFacts> = {}): ListFacts => ({
      lines: [{ index: 1, isNew: true, removed: false }, { index: 2, isNew: true, removed: false }],
      supplier: 'New Traders',
      customer: null,
      ...over,
    });
    expect(stillAsked(lines, list())).toBe(lines);
    expect(stillAsked(lines, list({ lines: [{ index: 1, isNew: true, removed: false }, { index: 2, isNew: false, removed: false }] }))).toHaveLength(1);
    expect(stillAsked(lines, list({ lines: [{ index: 1, isNew: true, removed: true }, { index: 2, isNew: true, removed: false }] }))).toHaveLength(1);
    expect(stillAsked([held({})], list({ supplierOnFile: true }))).toHaveLength(0);
  });

  it('lets go of what a changed list no longer asks', () => {
    const list: ListFacts = { lines: [{ index: 1, isNew: true, removed: false }], supplier: 'New Traders', customer: null };
    const answered = held({}, 'South');
    const unanswered = held({ module: 'products', key: 'contractId', type: 'reference' });
    expect(afterListEdit([answered, unanswered], list, list)).toEqual([answered]);
    // The values were for the supplier that was named before.
    expect(afterListEdit([answered], list, { ...list, supplier: 'Other Traders' })).toEqual([]);
  });

  it('is ready only when every answer is usable, and false counts', () => {
    expect(fieldsReady([held({ type: 'boolean' }, false)])).toBe(true);
    expect(fieldsReady([held({ type: 'boolean' })])).toBe(false);
    expect(fieldsReady([held({ type: 'number' }, 'abc')])).toBe(false);
    expect(fieldsReady([held({ type: 'date' }, '2027-02-30')])).toBe(false);
    expect(fieldsReady([held({ type: 'multiselect' }, [])])).toBe(false);
    expect(fieldsReady([held({ type: 'reference' }, 'x')])).toBe(false);
    expect(fieldProblem(held({ type: 'reference' }))).toContain('website');
    expect(fieldProblem(held({ type: 'number' }, 'abc'))).toBe('Enter a number.');
    expect(fieldProblem(held({ type: 'text' }))).toBeNull();
  });

  it('sends every answer in the server’s shape, per line where it was asked per line', () => {
    const body = fieldValuesBody([
      held({ type: 'number', key: 'credit' }, '1,500'),
      held({ type: 'boolean', key: 'local' }, false),
      held({ type: 'multiselect', key: 'tags' }, ['a']),
      held({ module: 'products', key: 'hsnCode', line: 1 }, ' 1006 '),
      held({ module: 'products', key: 'hsnCode', line: 3 }, '1701'),
      held({ key: 'empty' }, '  '),
    ]);
    expect(body).toEqual({ fieldValues: { suppliers: { credit: 1500, local: false, tags: ['a'] }, products: { hsnCode: { '1': '1006', '3': '1701' } } } });
    expect(fieldValuesBody([])).toBeUndefined();
  });
});
