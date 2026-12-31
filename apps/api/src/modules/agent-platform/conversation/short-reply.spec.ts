import { shortReply, withoutOpening } from './short-reply';

const approve = [{ id: 'approve #85', title: 'Approve' }, { id: 'cancel #85', title: 'Cancel' }] as never;
const today = '2026-12-31';

describe('shortReply', () => {
  const draft = '💳 *Invoice draft*\nCustomer: Tharun (walk-in)\nInvoice date: 2026-12-31\n- 20 PCS × CCTV Power Supply @ ₹2,154.52 = ₹43,090.4\n*Total: ₹50,846.67*\n\nReply *approve* to issue this invoice, *cancel* to discard, or tell me what to change.';
  const short = '💳 *Invoice draft #85*\nCustomer: Tharun (walk-in)\n- 20 PCS × CCTV Power Supply @ ₹2,154.52 = ₹43,090.4\n*Total: ₹50,846.67*';
  it('has one heading, no date of today, and leaves approving to the button', () => {
    expect(shortReply({ body: `📋 *Draft #85 — this is what you are approving:*\n${draft}`, buttons: approve }, today).body).toBe(short);
  });
  it('keeps the number on a draft shown again after a change: "ok" is matched to it', () => {
    expect(shortReply({ body: draft, buttons: approve }, today).body).toBe(short);
  });
  it('keeps another date, and how to approve where there is no button', () => {
    expect(shortReply({ body: draft.replace(today, '2026-12-30') }, today).body).toContain('Invoice date: 2026-12-30');
    expect(shortReply({ body: draft }, today).body).toContain('Reply *approve*');
  });
  it('asks one thing: the list of all that is missing goes when a question stands below', () => {
    const body = '📝 *Purchase order draft*\n1. led bulb — 10\n\n⚠️ Fix these before approving:\n• Line 1: pick one\n• Line 1: the rate is missing\n\n👉 Which one is it?';
    const list = { buttonText: 'Choose', rows: [{ id: 'pick #7 product 1:x', title: 'LED 9W' }, { id: 'cancel #7', title: 'Cancel' }] } as never;
    expect(shortReply({ body, list }, today).body).toBe('📝 *Purchase order draft #7*\n1. led bulb — 10\n\n👉 Which one is it?');
    expect(shortReply({ body: body.replace('👉 Which one is it?', '') }, today).body).toContain('the rate is missing');
  });
  it('leaves an ordinary answer as it is', () => {
    const reply = { body: 'Blue Pen: *37* pcs' };
    expect(shortReply(reply, today)).toBe(reply);
  });
});

describe('withoutOpening', () => {
  it('drops the sentence that only says it will help', () => {
    expect(withoutOpening("I'll help you create an invoice for 20 pieces of ELEC0099. Which customer?")).toBe('Which customer?');
    expect(withoutOpening('Sure! I can help you order that. which supplier?')).toBe('Which supplier?');
  });
  it('keeps everything that says something', () => {
    for (const said of ['Which customer?', "I'll help you create an invoice.", 'Yes, 5 are in stock.', 'கடுகு: 8 கிலோ']) expect(withoutOpening(said)).toBe(said);
  });
});
