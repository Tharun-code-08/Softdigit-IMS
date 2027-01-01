import { fillBlanks, unknownBlanks } from './email-blanks';

const values = { name: 'Ravi', company: '', need: '20 chairs', staff: 'Priya', shop: 'T Nagar' };

describe('the blanks of an email template', () => {
  it('fills them in, however they are written', () => {
    expect(fillBlanks('Dear {{ Name }}, about {{need}}.\n\nRegards,\n{{staff}}, {{shop}}', values)).toBe('Dear Ravi, about 20 chairs.\n\nRegards,\nPriya, T Nagar');
  });

  it('leaves no hole where nothing is known', () => {
    expect(fillBlanks('Hello {{company}}, we have {{need}}  for {{company}} you', values)).toBe('Hello, we have 20 chairs for you');
  });

  it('names a blank that it does not know', () => {
    expect(unknownBlanks('{{name}} {{price}} {{ price }} {{Shop}}')).toEqual(['price']);
  });

  it('does not fill in what somebody typed into a blank', () => {
    expect(fillBlanks('About {{need}}', { ...values, need: '{{staff}}' })).toBe('About {{staff}}');
  });
});
