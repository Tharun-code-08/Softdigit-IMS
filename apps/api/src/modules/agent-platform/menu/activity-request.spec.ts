import { parseActivityRequest } from './activity-request';

describe('parseActivityRequest', () => {
  it.each([
    ['whatsapp activity', {}],
    ['WhatsApp Activity', {}],
    ['show whatsapp usage', {}],
    ['whatsapp stats?', {}],
    ['whatsapp failures', {}],
    ['please show the whatsapp report', {}],
    ['whatsapp activity 30 days', { days: 30 }],
    ['whatsapp activity last 14 days', { days: 14 }],
    ['whatsapp activity for the past 1 day', { days: 1 }],
    ['whatsapp activity last week', { days: 7 }],
    ['whatsapp activity last month', { days: 30 }],
  ])('%s', (text, expected) => {
    expect(parseActivityRequest(text)).toEqual(expected);
  });

  it('leaves everything else to the assistant', () => {
    for (const text of ['how do I use whatsapp?', 'whatsapp', 'usage', 'activity', 'whatsapp activity of Kumar', 'whatsapp activity 100 days', 'send the whatsapp activity to Ravi', 'whatsapp activity 0 days extra', '']) {
      expect(parseActivityRequest(text)).toBeNull();
    }
  });
});
