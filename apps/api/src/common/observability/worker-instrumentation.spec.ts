import { WorkerHost } from '@nestjs/bullmq';
import { WorkerInstrumentation } from './worker-instrumentation';
import { runJobAsCompany } from '../tenant/job-tenant';
import { TenantContext } from '../tenant/tenant-context';
import { JobUsageContext } from './job-usage-context';
import { Queue } from 'bullmq';
import { RequestContextStore } from '../context/request-context';

const companyId = '11111111-1111-4111-8111-111111111111';
describe('BullMQ tenant instrumentation registration', () => {
  it('indexes tenant enqueue operations and preserves server correlation without connecting test doubles to Redis', async () => {
    const queue = Object.create(Queue.prototype) as Queue;
    Object.defineProperty(queue, 'name', { value: 'exports' });
    const add = jest.fn().mockResolvedValue({ id: 'queued' });
    queue.add = add; queue.addBulk = jest.fn();
    const usage = { queuedOperation: jest.fn().mockResolvedValue('operation-key'), cancelQueuedOperation: jest.fn() };
    new WorkerInstrumentation({ getProviders: () => [{ instance: queue }] } as never, usage as never, { register: jest.fn() } as never).onApplicationBootstrap();
    const requestId = '22222222-2222-4222-8222-222222222222';
    await TenantContext.run({ companyId, systemAccess: false, inRLSTx: false }, () => RequestContextStore.run({ requestId }, () => queue.add('pdf', { correlationId: 'untrusted', privatePayload: 'not-metered' }, { jobId: 'export-1' })));
    expect(usage.queuedOperation).toHaveBeenCalledWith({ companyId, key: 'bull:exports:export-1', queueName: 'exports', jobId: 'export-1', jobType: 'exports', correlationId: requestId });
    expect(add).toHaveBeenCalledWith('pdf', expect.objectContaining({ correlationId: requestId }), { jobId: 'export-1' });
    add.mockRejectedValueOnce(new Error('Redis unavailable'));
    await expect(TenantContext.run({ companyId, systemAccess: false, inRLSTx: false }, () => queue.add('pdf', {}, { jobId: 'export-2' }))).rejects.toThrow('Redis unavailable');
    expect(usage.cancelQueuedOperation).toHaveBeenCalledWith(companyId, 'operation-key');
  });
  it('wraps before registrar binding and preserves server-resolved ownership and retry correlation', async () => {
    const work = jest.fn(async () => { expect(TenantContext.get()?.companyId).toBe(companyId); expect(JobUsageContext.get()).toBeUndefined(); return 'done'; });
    class TestWorker extends WorkerHost { process(_job?: unknown) { return runJobAsCompany('test', () => companyId, work); } }
    const worker = new TestWorker(); const before = worker.process;
    const trackOperation = jest.fn(async (_input: { companyId: string; key: string; correlationId: string; retry?: boolean }, callback: () => unknown) => callback());
    const register = jest.fn(() => expect(worker.process).not.toBe(before));
    const instrument = new WorkerInstrumentation({ getProviders: () => [{ instance: worker }] } as never, { trackOperation } as never, { register } as never);
    instrument.onApplicationBootstrap(); instrument.onApplicationBootstrap();
    expect(register).toHaveBeenCalledTimes(1);
    const job: { id: string; queueName: string; data: Record<string, unknown>; timestamp: number; attemptsMade: number; updateData: jest.Mock } = { id: 'server-job-1', queueName: 'exports', data: { privatePayload: 'never-recorded' }, timestamp: Date.now() - 100, attemptsMade: 1, updateData: jest.fn(async (data: Record<string, unknown>) => { job.data = data; }) };
    expect(await worker.process(job as never)).toBe('done');
    expect(job.updateData).toHaveBeenCalledTimes(1);
    const correlationId = trackOperation.mock.calls[0][0].correlationId;
    expect(correlationId).toMatch(/^[a-f0-9-]{36}$/);
    await worker.process(job as never);
    expect(trackOperation.mock.calls[1][0]).toMatchObject({ companyId, key: 'bull:exports:server-job-1', correlationId, retry: true });
    expect(JSON.stringify(trackOperation.mock.calls[0][0])).not.toContain('privatePayload');
  });
  it('does not invent tenant attribution for a platform maintenance tick', async () => {
    class Maintenance extends WorkerHost { async process(_job?: unknown) { return 'maintained'; } }
    const worker = new Maintenance(); const trackOperation = jest.fn();
    new WorkerInstrumentation({ getProviders: () => [{ instance: worker }] } as never, { trackOperation } as never, { register: jest.fn() } as never).onApplicationBootstrap();
    expect(await worker.process({ id: 'maintenance', queueName: 'maintenance', data: {}, updateData: jest.fn() } as never)).toBe('maintained');
    expect(trackOperation).not.toHaveBeenCalled();
  });
});
