import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ documents: vi.fn<() => Promise<unknown>>(), steps: vi.fn<() => Promise<void>>() }));
vi.mock('@/lib/warehouse-queue', () => ({ syncWarehouseQueue: mocks.documents }));
vi.mock('@/lib/crm/send-steps', () => ({ syncCrmSteps: mocks.steps }));

import { sendAllThatWaits } from './send-waiting';

beforeEach(() => {
  vi.clearAllMocks();
  mocks.documents.mockResolvedValue([]);
  mocks.steps.mockResolvedValue(undefined);
});

it('sends the documents, and what was done in the CRM', async () => {
  await sendAllThatWaits();
  expect([mocks.documents.mock.calls.length, mocks.steps.mock.calls.length]).toEqual([1, 1]);
});

it('sends the one also when the other cannot be sent, and says why', async () => {
  const problem = new Error('Cannot reach the server.');
  mocks.documents.mockRejectedValueOnce(problem);
  let isDone = false;
  mocks.steps.mockImplementationOnce(async () => {
    await new Promise((resolve) => setTimeout(resolve, 5));
    isDone = true;
  });
  await expect(sendAllThatWaits()).rejects.toBe(problem);
  expect(isDone).toBe(true);
  mocks.steps.mockRejectedValueOnce(problem);
  await expect(sendAllThatWaits()).rejects.toBe(problem);
});
