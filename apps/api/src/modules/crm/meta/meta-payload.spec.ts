import { noticesOf, typedLead } from './meta-payload';

const body = (value: string, field = 'leadgen', object = 'page') => Buffer.from(`{"object":"${object}","entry":[{"id":"9","time":1,"changes":[{"field":"${field}","value":${value}}]}]}`);
const field = (name: string, ...values: string[]) => ({ name, values });

describe('the notice Meta sends about a lead', () => {
  it('keeps ids exact when they come as bare numbers too long for a number', () => {
    expect(noticesOf(body('{"leadgen_id":12345678901234567,"page_id":98765432109876543}'))).toEqual([{ pageId: '98765432109876543', leadgenId: '12345678901234567' }]);
  });

  it('reads ids that come as text', () => {
    expect(noticesOf(body('{"leadgen_id":"444","page_id":"555"}'))).toEqual([{ pageId: '555', leadgenId: '444' }]);
  });

  it('takes nothing from other fields, other objects or a body it cannot read', () => {
    expect(noticesOf(body('{"leadgen_id":"1","page_id":"2"}', 'feed'))).toEqual([]);
    expect(noticesOf(body('{"leadgen_id":"1","page_id":"2"}', 'leadgen', 'instagram'))).toEqual([]);
    expect(noticesOf(Buffer.from('not json'))).toEqual([]);
    expect(noticesOf(Buffer.from('{"object":"page","entry":[{"changes":[{"field":"leadgen","value":{}}]}]}'))).toEqual([]);
  });
});

describe('the lead as Meta gives it', () => {
  it('reads the usual fields and keeps the other questions as answers', () => {
    const lead = { platform: 'ig', campaign_name: 'Diwali offer', field_data: [field('full_name', 'Asha R'), field('phone_number', '+919876543210'), field('email', 'Asha@Example.com'), field('city', 'Chennai'), field('how_many_chairs?', '10', '12')] };
    expect(typedLead(lead, null)).toEqual({
      isTest: false,
      typed: { platform: 'instagram', name: 'Asha R', phone: '+919876543210', email: 'asha@example.com', city: 'Chennai', message: null, answers: [{ question: 'how many chairs?', answer: '10, 12' }], campaign: 'Diwali offer', ticks: [], textVersion: null },
    });
  });

  it('joins first and last name, and the campaign of the form wins', () => {
    const { typed } = typedLead({ platform: 'fb', campaign_name: 'Meta name', field_data: [field('first_name', 'Asha'), field('last_name', 'Raman'), field('work_email', 'asha@shop.in')] }, 'Ours');
    expect(typed).toMatchObject({ platform: 'facebook', name: 'Asha Raman', email: 'asha@shop.in', phone: null, campaign: 'Ours' });
  });

  it('names a lead without a name after how to reach them, and keeps a number it cannot read', () => {
    expect(typedLead({ field_data: [field('phone_number', '12')] }, null).typed).toMatchObject({ name: 'Facebook lead', phone: null, message: 'Phone as typed: 12' });
    expect(typedLead({ platform: 'ig', field_data: [] }, null).typed.name).toBe('Instagram lead');
    expect(typedLead({}, null).typed.name).toBe('Facebook lead');
  });

  it("marks the dummy lead of Meta's testing tool as a test", () => {
    expect(typedLead({ field_data: [field('full_name', '<test lead: dummy data for full_name>')] }, null).isTest).toBe(true);
  });
});
