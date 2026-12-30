import { readMessage, reportedStatus, windowOpen } from './wa-payload';

describe('what a WhatsApp message says', () => {
  it('reads text, captions, places and cards', () => {
    expect(readMessage({ type: 'text', text: { body: 'Is the table there?' } })).toMatchObject({ kind: 'text', body: 'Is the table there?', content: true });
    expect(readMessage({ type: 'image', image: { id: 'm1', mime_type: 'image/jpeg', caption: 'This one' } })).toMatchObject({ body: 'This one', media: { id: 'm1', mimeType: 'image/jpeg' }, content: true });
    expect(readMessage({ type: 'document', document: { id: 'm2', filename: 'list.pdf' } }).media).toEqual({ id: 'm2', mimeType: 'application/octet-stream', fileName: 'list.pdf' });
    expect(readMessage({ type: 'location', location: { latitude: 13, longitude: 80, name: 'Home' } }).body).toBe('Home, 13, 80');
  });
  it('knows what is no enquiry: a reaction, a sticker, an empty text, the choice of a branch', () => {
    for (const message of [{ type: 'reaction' }, { type: 'sticker', sticker: { id: 's' } }, { type: 'text', text: { body: '  ' } }]) expect(readMessage(message).content).toBe(false);
    expect(readMessage({ type: 'interactive', interactive: { list_reply: { id: 'crm:branch:shop-1', title: 'Anna Nagar' } } })).toMatchObject({ branch: 'shop-1', body: 'Anna Nagar', content: false });
  });
  it('allows a free answer for a little under 24 hours, and knows the statuses Meta reports', () => {
    const now = new Date('2027-01-02T10:00:00Z');
    expect(windowOpen(new Date('2027-01-01T10:30:00Z'), now)).toBe(true);
    expect(windowOpen(new Date('2027-01-01T10:04:00Z'), now)).toBe(false);
    expect(windowOpen(null, now)).toBe(false);
    expect([reportedStatus('delivered'), reportedStatus('deleted')]).toEqual(['DELIVERED', null]);
  });
});
