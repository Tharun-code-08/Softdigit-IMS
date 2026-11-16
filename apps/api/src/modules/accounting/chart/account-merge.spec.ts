import { Prisma } from '@prisma/client';
import { accountsProblem, balanceOfDimensions, type MergeAccount, transferLines } from './account-merge';

const acc = (over: Partial<MergeAccount>): MergeAccount => ({ id: 'a', code: '5230', name: 'Courier', rootType: 'EXPENSE', accountType: 'EXPENSE_ACCOUNT', isGroup: false, isActive: true, isFrozen: false, templateKey: null, currency: null, mergedIntoId: null, ...over });

describe('account merge', () => {
  const source = acc({ id: 's', code: '5230', name: 'Courier charges' });
  const target = acc({ id: 't', code: '5231', name: 'Courier and postage' });

  it('allows two postable accounts of one kind, the old one not a system account', () => {
    expect(accountsProblem(source, target)).toBeNull();
    // The new account may be a system account: the books keep posting to it.
    expect(accountsProblem(source, { ...target, templateKey: 'telephone' })).toBeNull();
  });

  it('refuses what cannot be merged, saying why', () => {
    expect(accountsProblem(source, source)).toBe('An account cannot be merged into itself');
    expect(accountsProblem({ ...source, isGroup: true }, target)).toMatch(/not groups/);
    expect(accountsProblem({ ...source, mergedIntoId: 'x' }, target)).toBe('5230 Courier charges was merged already');
    expect(accountsProblem(source, { ...target, mergedIntoId: 'x' })).toMatch(/merge into that one/);
    expect(accountsProblem(source, { ...target, isFrozen: true })).toBe('5231 Courier and postage is frozen');
    expect(accountsProblem(source, { ...target, isActive: false })).toBe('5231 Courier and postage is inactive');
    expect(accountsProblem({ ...source, templateKey: 'office_rent' }, target)).toMatch(/one the books post to by themselves \(office_rent\)/);
    expect(accountsProblem(source, { ...target, rootType: 'INCOME' })).toBe('Both accounts must be expense accounts');
    expect(accountsProblem(source, { ...target, accountType: 'CHARGEABLE' })).toMatch(/same type \(EXPENSE_ACCOUNT and CHARGEABLE\)/);
    expect(accountsProblem(source, { ...target, currency: 'USD' })).toMatch(/same currency/);
  });

  it('moves each dimension of the balance across, debit and credit balances alike, nil ones not at all', () => {
    const lines = transferLines('s', 't', [
      { shopId: 'shop-a', costCenterId: null, partyType: null, partyId: null, amount: '1500.00' },
      { shopId: 'shop-b', costCenterId: 'cc-1', partyType: null, partyId: null, amount: '-200.005' },
      { shopId: 'shop-c', costCenterId: null, partyType: null, partyId: null, amount: 0 },
    ]);
    const flat = lines.map((l) => [l.accountId, l.shopId, l.costCenterId, l.debit?.toFixed(2) ?? null, l.credit?.toFixed(2) ?? null]);
    expect(flat).toEqual([
      ['s', 'shop-a', null, null, '1500.00'],
      ['t', 'shop-a', null, '1500.00', null],
      ['s', 'shop-b', 'cc-1', '200.01', null],
      ['t', 'shop-b', 'cc-1', null, '200.01'],
    ]);
    // The voucher balances.
    const total = lines.reduce((sum, l) => sum.add(l.debit ?? 0).sub(l.credit ?? 0), new Prisma.Decimal(0));
    expect(total.toFixed(2)).toBe('0.00');
    expect(transferLines('s', 't', [])).toEqual([]);
  });

  it('keeps a party line with its party', () => {
    const [off, on] = transferLines('s', 't', [{ shopId: 'shop-a', costCenterId: null, partyType: 'SUPPLIER', partyId: 'sup-1', amount: '-750' }]);
    expect([off.partyType, off.partyId, off.debit?.toFixed(2), on.partyId, on.credit?.toFixed(2)]).toEqual(['SUPPLIER', 'sup-1', '750.00', 'sup-1', '750.00']);
    expect(balanceOfDimensions([{ shopId: null, costCenterId: null, partyType: null, partyId: null, amount: 100 }, { shopId: null, costCenterId: null, partyType: null, partyId: null, amount: -40 }]).toFixed(2)).toBe('60.00');
  });
});
