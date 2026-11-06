import { WebhookAction } from '../plugins/action-registry';
import { fakeHttp, policyFor, runConnector } from './connector-test-kit';

describe('connector test kit', () => {
  it('runs a connector against fake HTTP and records what it sent', async () => {
    const http = fakeHttp([{ status: 202 }]);
    const res = await runConnector(new WebhookAction(policyFor('hooks.example.com'), http.deps), { url: 'https://hooks.example.com/in' });
    expect(res).toMatchObject({ performed: true, detail: 'webhook: delivered (HTTP 202)' });
    expect(http.requests).toEqual([expect.objectContaining({ method: 'POST', url: 'https://hooks.example.com/in' })]);
    expect(JSON.parse(http.requests[0].body!)).toMatchObject({ event: 'workflow.action', context: { nodeKey: 'node-1' } });
  });

  it('classifies failures the way the runner retries them', async () => {
    const action = (replies: Parameters<typeof fakeHttp>[0]) => new WebhookAction(policyFor('hooks.example.com'), fakeHttp(replies).deps);
    expect(await runConnector(action([{ status: 503 }]), { url: 'https://hooks.example.com/in' })).toMatchObject({ performed: false, retryable: true });
    expect(await runConnector(action([{ status: 429 }]), { url: 'https://hooks.example.com/in' })).toMatchObject({ retryable: true });
    expect(await runConnector(action([{ status: 400 }]), { url: 'https://hooks.example.com/in' })).toMatchObject({ retryable: false });
    expect(await runConnector(action([{ error: 'ECONNRESET' }]), { url: 'https://hooks.example.com/in' })).toMatchObject({ retryable: true });
    expect(await runConnector(action([{ status: 200 }]), { url: 'https://other.example.com/in' })).toMatchObject({ retryable: false, detail: expect.stringMatching(/blocked/) });
  });

  it("refuses params the action's contract would refuse at save time", async () => {
    await expect(runConnector(new WebhookAction(policyFor('h.example.com'), fakeHttp([{ status: 200 }]).deps), { urll: 'x' })).rejects.toThrow(/no parameter "urll"/);
  });
});
