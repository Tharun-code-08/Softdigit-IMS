import { AgentTaskStatus } from '@prisma/client';
import { APPROVAL_WORDS, asksForApproval, claimsDone, claimsDraftMade, honestReply, plainWords } from './reply-guard';

const FALSE_SUCCESS = 'Task #23 approved. Added 57 new products: GEN033–GEN089';

describe('reply guard', () => {
  it.each([
    FALSE_SUCCESS,
    '✅ Added 57 new products.',
    'I have added all the items to your catalogue.',
    "I've successfully created the purchase order.",
    'Your products have been added.',
    'They may not show yet because of a search indexing delay.',
  ])('knows "%s" for a claim', (text) => expect(claimsDone(text)).toBe(true));

  it.each([
    'There are 42 pens in stock.',
    'PO-00012 was created on 3 December for Ravi Traders.',
    'Nothing has been added yet.',
    'Once you approve, the products will be created.',
    "I've made a draft for you: reply *approve* to add it.",
    '3 orders today, ₹4,500 in all.',
    'I can draft it, but I have not saved anything.',
    'Yes, the goods receipt GR-5 has been posted.',
    '✅ PO-12 approved on 3 December.',
  ])('lets "%s" through', (text) => expect(claimsDone(text)).toBe(false));

  it('replaces the false success with the true state', () => {
    const reply = honestReply(FALSE_SUCCESS, { pending: null, last: { taskNumber: 22, status: AgentTaskStatus.COMPLETED } });
    expect(reply).toContain('nothing waiting for your approval');
    expect(reply).toContain('nothing was added');
    expect(reply).toContain('Task #22');
    expect(reply).not.toContain('GEN033');
  });

  it('does not let a written-out draft stand for a real one', () => {
    const fake = '📝 New products\n1. Rice 5kg — ₹450\nReply *approve* to add these.';
    expect(asksForApproval(fake)).toBe(true);
    expect(honestReply(fake, { pending: null, last: null })).toContain('haven’t made a draft');
    expect(honestReply(fake, { pending: { taskNumber: 24, fromThisTurn: true }, last: null })).toBe(fake);
  });

  it('lets a clarifying yes/no question through', () => {
    const question = 'Shall I draft it for Ravi Traders? Reply yes to confirm.';
    expect(honestReply(question, { pending: null, last: null })).toBe(question);
  });

  it('keeps a waiting draft waiting', () => {
    expect(honestReply(FALSE_SUCCESS, { pending: { taskNumber: 24, fromThisTurn: false }, last: null })).toContain('Task #24 is still waiting');
  });

  it.each(['approve all', 'yes approve', 'Approve task 23', 'approve all the items', 'ok confirm these 57 products'])('reads "%s" as an approval', (text) => expect(APPROVAL_WORDS.test(text)).toBe(true));

  it.each(['yes', 'confirm sales order SO-12', 'approved by Ravi', 'approve the PO for Ravi Traders'])('leaves "%s" to the rest', (text) => expect(APPROVAL_WORDS.test(text)).toBe(false));

  it('takes tool names out of a reply', () => {
    expect(plainWords('I can draft new products (create_product) or use update_product.', ['create_product', 'update_product'])).toBe('I can draft new products or use update product.');
  });
});

describe('claimsDraftMade', () => {
  it.each([
    'Your updated purchase order draft #7 is ready to review: 80 × Blue Pen.',
    'Draft #8 is ready to review: 50 × Blue Pen at ₹25.',
    'Updated: the draft is ready to review.',
    'Purchase Order #PO-00013\nSupplier: Zenith Traders\nStatus: DRAFT',
    'Done. Approve or cancel.',
  ])('knows %j says a draft was made or changed', (text) => expect(claimsDraftMade(text)).toBe(true));

  it.each([
    'Which supplier should I order from?',
    'Blue Pen has 120 in stock.',
    'Once you approve or cancel the draft, I can start another.',
    'I have not made a draft yet.',
    'Draft #7 is still waiting for your approval.',
    '',
  ])('does not take %j for one', (text) => expect(claimsDraftMade(text)).toBe(false));
});
