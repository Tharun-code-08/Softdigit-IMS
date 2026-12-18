import { Logger } from '@nestjs/common';
import { FLOW_UNAVAILABLE_MESSAGE, FlowEndpointService, type FlowEndpointHandler } from './flow-endpoint.service';

const handler = (serves: (t: string) => boolean): FlowEndpointHandler & { handle: jest.Mock } => ({
  key: 'purchase_order',
  serves: jest.fn(async (token: string) => serves(token)),
  handle: jest.fn(async () => ({ screen: 'ITEMS', data: { ok: true } })),
});

describe('FlowEndpointService', () => {
  it('answers Meta’s health check', async () => {
    expect(await new FlowEndpointService().handle({ version: '3.0', action: 'ping' })).toEqual({ data: { status: 'active' } });
  });

  it('acknowledges Meta’s notice that an earlier answer was invalid, and does nothing else', async () => {
    const service = new FlowEndpointService();
    const h = handler(() => true);
    service.register(h);
    expect(await service.handle({ action: 'data_exchange', flow_token: 't', data: { error: 'INVALID_SCREEN_RESPONSE', error_message: 'x' } })).toEqual({ data: { acknowledged: true } });
    expect(h.handle).not.toHaveBeenCalled();
  });

  it('logs what the phone said was wrong with an answer (the error, the screen and its message), and never the form’s token', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    try {
      const service = new FlowEndpointService();
      await service.handle({ action: 'data_exchange', screen: 'ITEMS', flow_token: 'secret-token', data: { error: 'invalid-screen-transition', error_message: 'Next screen is not in the routing model' } });
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn.mock.calls[0]![0]).toBe('Flow client error: invalid-screen-transition on screen ITEMS: Next screen is not in the routing model');
      expect(String(warn.mock.calls[0]![0])).not.toContain('secret-token');
    } finally {
      warn.mockRestore();
    }
  });

  it('hands a request to the form that serves its token', async () => {
    const service = new FlowEndpointService();
    const other = handler(() => false);
    const mine = handler((t) => t === 'tok-1');
    service.register(other);
    service.register(mine);
    expect(await service.handle({ action: 'INIT', flow_token: 'tok-1' })).toEqual({ screen: 'ITEMS', data: { ok: true } });
    expect(mine.handle).toHaveBeenCalledWith({ action: 'INIT', flow_token: 'tok-1' });
    expect(other.handle).not.toHaveBeenCalled();
  });

  it('shows a message, and changes nothing, when no form serves the token or there is none', async () => {
    const service = new FlowEndpointService();
    const expected = { data: { error_message: FLOW_UNAVAILABLE_MESSAGE } };
    expect(await service.handle({ action: 'INIT', flow_token: 'unknown' })).toEqual(expected);
    service.register(handler(() => false));
    expect(await service.handle({ action: 'data_exchange', flow_token: 'unknown' })).toEqual(expected);
    expect(await service.handle({ action: 'data_exchange' })).toEqual(expected);
    expect(await service.handle({ action: 'data_exchange', flow_token: 42 as never })).toEqual(expected);
  });
});
