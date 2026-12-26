import { QueryClient } from '@tanstack/react-query';
import { expect, it } from 'vitest';
import { tellsIdleTime } from '@/lib/hr-door';
import { forgetHrData } from './hr-access';

const hooks = import.meta.glob<string>(['../../../hooks/use-*.ts', '!../../../hooks/*.test.ts'], { query: '?raw', import: 'default', eager: true });
/** By the hook: the first word of each of its query keys, as far as it calls an address of the HR pages. */
const loaded = Object.entries(hooks).flatMap(([file, text]) => {
  const isOfHr = [...text.matchAll(/['`](\/[\w-]+)/g)].some(([, address]) => tellsIdleTime(address));
  return isOfHr ? [...text.matchAll(/(?:queryKey: |[A-Z_]+ = )\[\s*'([a-z-]+)'/g)].map(([, key]) => ({ file, key })) : [];
});

it('locking HR takes everything out of the memory that a hook has loaded from an HR address', () => {
  expect(loaded.length).toBeGreaterThan(20);
  const client = new QueryClient();
  for (const { key } of loaded) client.setQueryData([key, 'something'], 'Asha');
  forgetHrData(client);
  expect(loaded.filter(({ key }) => client.getQueryData([key, 'something']) !== undefined)).toEqual([]);
});
