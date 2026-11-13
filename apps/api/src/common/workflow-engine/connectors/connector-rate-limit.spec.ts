import { ConnectorRunnerConsumer } from './connector-runner.consumer';
describe('connector quota outage safety', () => {
  it('persists a retry decision and does not call the external integration when Redis is down', async () => {
    const update = jest.fn(); const execute = jest.fn();
    const consumer = new ConnectorRunnerConsumer(
      { connectorExecution: { upsert: async () => ({ id: 'execution', status: 'RUNNING' }), update } } as never,
      { isExecutable: () => true, execute } as never,
      { isEnabled: async () => true } as never,
      { eval: jest.fn().mockRejectedValue(new Error('Redis unavailable')) } as never,
    );
    await expect(consumer.handle({ companyId: '11111111-1111-4111-8111-111111111111', eventId: 'event', correlationId: 'correlation', payload: { actionType: 'test', params: {}, workflowKey: 'flow', workflowVersion: 1, nodeKey: 'node' } } as never)).rejects.toThrow('rate limit');
    expect(update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: 'RETRYING' }) }));
    expect(execute).not.toHaveBeenCalled();
  });
});
