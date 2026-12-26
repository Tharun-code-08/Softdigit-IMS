import type { Type } from '@nestjs/common';
import { NamedFields } from '../../hr-setup/refusals';
import { ApproveDueFileDto, MoveDueDto, PayDueDto } from './dues.dto';

const KEY = '7c0e6d2a-1111-4222-8333-944444444444';
/** The field that is refused, or null. */
const refusedField = (dto: Type, body: object) =>
  new NamedFields(dto).transform(body, { type: 'body', metatype: dto }).then(() => null, (error: { getResponse: () => { details: { field: string } } }) => error.getResponse().details.field);

describe('the days that are typed about a due', () => {
  const forms: [string, Type, string, object][] = [
    ['the day of a payment', PayDueDto, 'paidOn', { amount: '100', challan: 'CH-1', key: KEY }],
    ['a new last day', MoveDueDto, 'dueOn', { reason: 'More time', version: 0 }],
    ['the day of an approved return', ApproveDueFileDto, 'approvedOn', {}],
  ];

  it.each(forms)('%s is a day that the calendar has', async (_, dto, field, more) => {
    const refused = (day: unknown) => refusedField(dto, { ...more, [field]: day });
    expect([await refused('2027-02-28'), await refused('2028-02-29')]).toEqual([null, null]);
    for (const day of ['2027-02-31', '2027-02-29', '2027-04-31', '2027-13-01', '0027-02-15', '2027-2-5', '', 5]) expect([day, await refused(day)]).toEqual([day, field]);
  });

  it('only the last day and the approval can be taken away', async () => {
    const answers = await Promise.all(forms.map(([, dto, field, more]) => refusedField(dto, { ...more, [field]: null })));
    expect(answers).toEqual(['paidOn', null, null]);
  });
});
