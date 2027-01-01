import { describe, expect, it } from 'vitest';
import { heldForm } from '@/lib/kit/kept-form';
import { countBody, countedIn, countProblems, emptyCount, isEmptyCount, shownCount, type CountForm, type NewStocktake } from './count-form';

const filled = (more: Partial<CountForm> = {}): CountForm => ({ ...emptyCount('town'), approverId: 'asha', ...more });

describe('a new stock count', () => {
  it('names its shop, and the category only where one is counted', () => {
    expect(countBody(filled({ category: 'Grocery' }), 'me')).toEqual({ shopId: 'town', countType: 'FULL', approvalAssigneeId: 'asha', counterId: 'me' });
    expect(countBody(filled({ countType: 'CATEGORY', category: ' Grocery ', remarks: ' Year end ' }), 'me')).toMatchObject({ categoryFilter: 'Grocery', remarks: 'Year end' });
  });

  it('needs a shop, a category and somebody who can approve it there', () => {
    expect(countProblems({ ...emptyCount(''), countType: 'CATEGORY' }, [])).toEqual({ shopId: 'Choose the shop', category: 'Choose the category to count', approverId: 'Choose who will approve this count' });
    expect(countProblems(filled(), [{ id: 'asha' }])).toEqual({});
    // Chosen for another shop, or no longer allowed to.
    expect(countProblems(filled(), [{ id: 'ravi' }])).toEqual({ approverId: 'Choose who will approve this count' });
    // The list could not be read: the server decides.
    expect(countProblems(filled(), undefined)).toEqual({});
    expect({ ...filled(), ...countedIn('main') }).toMatchObject({ shopId: 'main', approverId: '' });
  });

  it('is worth keeping once more than the shop is chosen', () => {
    expect([isEmptyCount(emptyCount('town')), isEmptyCount(filled()), isEmptyCount({ ...emptyCount('town'), remarks: 'x' })]).toEqual([true, false, false]);
  });

  it('shows the unfinished save of an older version of the app, and leaves what is sent as it was', () => {
    const older = { countType: 'CATEGORY', categoryFilter: 'Grocery', approvalAssigneeId: 'asha', counterId: 'me' };
    const { request, shown } = heldForm<NewStocktake>(older);
    expect(shown).toBeNull();
    expect(request).toBe(older);
    expect(shownCount(request)).toEqual({ shopId: '', countType: 'CATEGORY', category: 'Grocery', approverId: 'asha', remarks: '' });
  });
});
