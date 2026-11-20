import { ForbiddenException } from '@nestjs/common';
import { assertMayDefineSync, assertMayRedirectSyncs } from './sync-permissions';

const as = (permissions: string[]) => ({ permissions });
const code = (fn: () => void) => {
  try {
    fn();
    return 'ok';
  } catch (err) {
    expect(err).toBeInstanceOf(ForbiddenException);
    return ((err as ForbiddenException).getResponse() as { code: string }).code;
  }
};

describe('who may decide what a sync that writes into the books does', () => {
  it('needs what the same records need over the API: any one of them, or "*"', () => {
    expect(code(() => assertMayDefineSync(as(['api:manage']), 'RAZORPAY', 'payment'))).toBe('SYNC_FORBIDDEN');
    expect(code(() => assertMayDefineSync(as(['shop:write']), 'RAZORPAY', 'payment'))).toBe('ok');
    expect(code(() => assertMayDefineSync(as(['billing:write']), 'RAZORPAY', 'payment'))).toBe('ok');
    expect(code(() => assertMayDefineSync(as(['accounting:read']), 'RAZORPAY', 'settlement'))).toBe('SYNC_FORBIDDEN');
    expect(code(() => assertMayDefineSync(as(['accounting:bank']), 'RAZORPAY', 'settlement'))).toBe('ok');
    expect(code(() => assertMayDefineSync(as(['*']), 'RAZORPAY', 'settlement'))).toBe('ok');
  });

  it('asks nothing more for a sync that writes nothing into the books', () => {
    expect(code(() => assertMayDefineSync(as([]), 'RAZORPAY', 'invoice'))).toBe('ok');
    expect(code(() => assertMayDefineSync(as([]), 'SHOPIFY', 'stock'))).toBe('ok');
  });

  it("checks each of a connection's syncs, and names the one refused", () => {
    const syncs = [
      { name: 'rzp-links', entity: 'invoice' },
      { name: 'rzp-statement', entity: 'settlement' },
    ];
    expect(code(() => assertMayRedirectSyncs(as(['accounting:bank']), 'RAZORPAY', syncs))).toBe('ok');
    expect(() => assertMayRedirectSyncs(as(['api:manage']), 'RAZORPAY', syncs)).toThrow(/Sync rzp-statement, a RAZORPAY settlement sync, writes into the books.*accounting:bank/);
    expect(code(() => assertMayRedirectSyncs(as([]), 'RAZORPAY', []))).toBe('ok');
  });
});
