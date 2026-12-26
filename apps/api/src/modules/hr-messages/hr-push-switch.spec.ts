import { generateKeyPairSync } from 'crypto';
import { Logger } from '@nestjs/common';
import { HrPushSwitch } from './hr-push-switch.service';

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048, publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } });
const KEY = JSON.stringify({ project_id: 'hr-test', client_email: 'push@hr-test.example', private_key: privateKey });

const setup = ({ key = KEY, isOn = true, hasPlan = true } = {}) =>
  new HrPushSwitch({ company: { count: async () => (hasPlan ? 1 : 0) } } as never, { isEnabled: async (_: string, feature: string) => isOn && feature === 'hr-messages' } as never, { get: (name: string) => (name === 'HR_PUSH_FIREBASE_KEY' ? key : undefined) } as never);

describe('whether pushes go out in a company', () => {
  afterEach(() => jest.restoreAllMocks());

  it('needs the key, the switch of the company and a plan that runs', async () => {
    expect(await setup().isOnIn('c1')).toBe(true);
    expect(await setup({ key: '' }).isOnIn('c1')).toBe(false);
    expect(await setup({ key: '  ' }).isOnIn('c1')).toBe(false);
    expect(await setup({ isOn: false }).isOnIn('c1')).toBe(false);
    expect(await setup({ hasPlan: false }).isOnIn('c1')).toBe(false);
  });

  it('a key that cannot be read is one line in the log without the key, and pushes stay off', async () => {
    const error = jest.spyOn(Logger.prototype, 'error').mockImplementation();
    const broken = setup({ key: '{"private_key": "SECRET-PART' });
    expect(await broken.isOnIn('c1')).toBe(false);
    expect(broken.firebase).toBeNull();
    expect(error).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(error.mock.calls)).not.toContain('SECRET-PART');
  });
});
