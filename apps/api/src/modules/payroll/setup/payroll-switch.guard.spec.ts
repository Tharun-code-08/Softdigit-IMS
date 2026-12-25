import type { ExecutionContext } from '@nestjs/common';
import { PayrollSwitchGuard } from './payroll-switch.guard';

const isEnabled = jest.fn();
const enter = (method: string, more: object = {}) => {
  const request = { method, user: { id: 'u1', companyId: 'c1', ...more } };
  return new PayrollSwitchGuard({ isEnabled } as never).canActivate({ switchToHttp: () => ({ getRequest: () => request }) } as ExecutionContext);
};

describe('the addresses of the new payroll', () => {
  beforeEach(() => isEnabled.mockReset().mockResolvedValue(true));

  it('are closed while it is off, for reading and for changing', async () => {
    isEnabled.mockResolvedValue(false);
    const refusal = { status: 403, response: { code: 'PAYROLL_OFF', message: 'The new payroll is not switched on for your company yet.' } };
    for (const method of ['GET', 'PATCH', 'POST', 'DELETE']) await expect(enter(method)).rejects.toMatchObject(refusal);
    expect(isEnabled).toHaveBeenCalledWith('c1', 'hr-payroll');
  });

  it('are open once it is on, and changed only by a signed-in person', async () => {
    for (const method of ['GET', 'PATCH']) await expect(enter(method)).resolves.toBe(true);
    for (const more of [{ apiKeyId: 'x' }, { supportSessionId: 'x' }]) {
      await expect(enter('GET', more)).resolves.toBe(true);
      await expect(enter('PATCH', more)).rejects.toMatchObject({ status: 403 });
    }
  });
});
