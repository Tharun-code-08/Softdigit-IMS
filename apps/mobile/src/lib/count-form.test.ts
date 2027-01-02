import { describe, expect, it } from 'vitest';
import { heldForm } from '@/lib/kit/kept-form';
import { toStocktake } from '@/lib/stock-count';
import { countBody, countedIn, countProblems, emptyCount, isEmptyCount, isForNow, MOST_CHOSEN, notStockedWords, shownCount, withCounter, withProducts, type CountForm, type NewStocktake } from './count-form';

const PEN = { id: 'pen', code: 'PEN-1', name: 'Blue pen' };
const INK = { id: 'ink', code: 'INK-1', name: 'Ink' };
const filled = (more: Partial<CountForm> = {}): CountForm => ({ ...emptyCount('town'), approverId: 'asha', ...more });

describe('a new stock count', () => {
  it('names its shop, and the category only where one is counted', () => {
    expect(countBody(filled({ category: 'Grocery' }), 'me')).toEqual({ shopId: 'town', countType: 'FULL', approvalAssigneeId: 'asha', counterId: 'me' });
    expect(countBody(filled({ countType: 'CATEGORY', category: ' Grocery ', remarks: ' Year end ' }), 'me')).toMatchObject({ categoryFilter: 'Grocery', remarks: 'Year end' });
  });

  it('names the chosen products, who counts and when', () => {
    const form = filled({ name: ' Month-end ', countType: 'SPOT', products: [PEN, INK], counterId: 'ravi', scheduledDate: '2027-01-05' });
    expect(countBody(form, 'me')).toEqual({ name: 'Month-end', shopId: 'town', countType: 'SPOT', productIds: ['pen', 'ink'], productCodes: ['PEN-1', 'INK-1'], approvalAssigneeId: 'asha', scheduledDate: '2027-01-05', counterId: 'ravi' });
    // What was chosen before stays in the form, and is not sent with a full count.
    expect(countBody({ ...form, countType: 'FULL' }, 'me')).not.toHaveProperty('productIds');
    expect(countProblems(filled({ countType: 'SPOT', counterId: 'gone' }), undefined, [{ id: 'ravi' }])).toEqual({ products: 'Choose the products to count', counterId: 'Choose who will count' });
  });

  it('is started at once only by who counts it, and today', () => {
    expect([filled(), filled({ counterId: 'ravi' }), filled({ scheduledDate: '2027-01-02' }), filled({ scheduledDate: '2027-01-03' })].map((form) => isForNow(form, '2027-01-02'))).toEqual([true, false, true, false]);
  });

  it('is approved by nobody who counts it', () => {
    expect([withCounter(filled(), 'asha'), withCounter(filled(), 'ravi')]).toEqual([{ counterId: 'asha', approverId: '' }, { counterId: 'ravi' }]);
  });

  it('takes each product once, and not too many', () => {
    expect(withProducts([PEN], [PEN, INK])).toEqual([PEN, INK]);
    expect(withProducts([], Array.from({ length: MOST_CHOSEN + 1 }, (_one, index) => ({ id: String(index), code: '', name: '' })))).toHaveLength(MOST_CHOSEN);
  });

  it('says which of them the shop does not stock', () => {
    const asked = { productIds: ['pen', 'ink'], productCodes: ['PEN-1', 'INK-1'] };
    const { items } = toStocktake({ id: 's1', items: [{ id: 'i1', productId: 'pen' }] });
    expect([notStockedWords({ items }, asked), notStockedWords({ items }, { productIds: ['pen'], productCodes: ['PEN-1'] }), notStockedWords({ items }, {})]).toEqual(['1 of 2 products. Not stocked here: INK-1.', null, null]);
  });

  it('needs a shop, a category and somebody who can approve it there', () => {
    expect(countProblems({ ...emptyCount(''), countType: 'CATEGORY' }, [])).toEqual({ shopId: 'Choose the shop', category: 'Choose the category to count', approverId: 'Choose who will approve this count' });
    expect(countProblems(filled(), [{ id: 'asha' }])).toEqual({});
    // Chosen for another shop, or no longer allowed to.
    expect(countProblems(filled(), [{ id: 'ravi' }])).toEqual({ approverId: 'Choose who will approve this count' });
    // The list could not be read: the server decides.
    expect(countProblems(filled(), undefined)).toEqual({});
    expect({ ...filled(), ...countedIn('main') }).toMatchObject({ shopId: 'main', approverId: '', counterId: '' });
  });

  it('is worth keeping once more than the shop is chosen', () => {
    expect([isEmptyCount(emptyCount('town')), isEmptyCount(filled()), isEmptyCount({ ...emptyCount('town'), remarks: 'x' })]).toEqual([true, false, false]);
    expect([{ name: 'x' }, { products: [PEN] }, { counterId: 'ravi' }, { scheduledDate: '2027-01-05' }].map((more) => isEmptyCount({ ...emptyCount('town'), ...more }))).toEqual([false, false, false, false]);
  });

  it('shows the unfinished save of an older version of the app, and leaves what is sent as it was', () => {
    const older = { countType: 'CATEGORY', categoryFilter: 'Grocery', approvalAssigneeId: 'asha', counterId: 'me' };
    const { request, shown } = heldForm<NewStocktake>(older);
    expect(shown).toBeNull();
    expect(request).toBe(older);
    expect(shownCount(request)).toEqual({ ...emptyCount(''), countType: 'CATEGORY', category: 'Grocery', approverId: 'asha' });
  });
});
