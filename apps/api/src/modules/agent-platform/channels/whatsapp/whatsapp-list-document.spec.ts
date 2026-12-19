import { WhatsAppAdapter, safeFilename } from './whatsapp.adapter';

const config = { get: jest.fn((key: string) => ({ WHATSAPP_PHONE_NUMBER_ID: '123', WHATSAPP_ACCESS_TOKEN: 'tok' })[key]) };
const json = (body: unknown, ok = true, status = ok ? 200 : 400) => ({ ok, status, json: async () => body, headers: new Headers() });

describe('WhatsAppAdapter.sendList', () => {
  const fetchMock = jest.fn();
  beforeEach(() => {
    fetchMock.mockReset();
    global.fetch = fetchMock as never;
  });
  const sent = () => JSON.parse(String(fetchMock.mock.calls[0][1].body));

  it('sends one section of rows with Meta’s limits applied', async () => {
    fetchMock.mockResolvedValueOnce(json({ messages: [{ id: 'wamid.L' }] }));
    const rows = Array.from({ length: 14 }, (_, i) => ({ id: `menu:${i}`.padEnd(250, 'x'), title: `A very long row title number ${i}`, description: 'd'.repeat(100) }));
    const result = await new WhatsAppAdapter(config as never).sendList({ to: '91', body: 'Pick one', buttonText: 'Open the menu now please', rows, sectionTitle: 'A section title that is too long' });
    expect(result).toEqual({ providerMessageId: 'wamid.L' });
    expect(fetchMock.mock.calls[0][0]).toBe('https://graph.facebook.com/v20.0/123/messages');
    const body = sent();
    expect(body).toMatchObject({ to: '91', type: 'interactive', interactive: { type: 'list', body: { text: 'Pick one' } } });
    const action = body.interactive.action;
    expect(action.button.length).toBeLessThanOrEqual(20);
    expect(action.sections).toHaveLength(1);
    expect(action.sections[0].title.length).toBeLessThanOrEqual(24);
    expect(action.sections[0].rows).toHaveLength(10);
    for (const row of action.sections[0].rows) {
      expect(row.id.length).toBeLessThanOrEqual(200);
      expect(row.title.length).toBeLessThanOrEqual(24);
      expect(row.description.length).toBeLessThanOrEqual(72);
    }
  });

  it('refuses a list with no rows before calling Meta', async () => {
    await expect(new WhatsAppAdapter(config as never).sendList({ to: '91', body: 'x', buttonText: 'Open', rows: [] })).rejects.toThrow(/at least one row/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('reports Meta’s refusal', async () => {
    fetchMock.mockResolvedValueOnce(json({ error: { message: 'Re-engagement message' } }, false, 400));
    await expect(new WhatsAppAdapter(config as never).sendList({ to: '91', body: 'x', buttonText: 'Open', rows: [{ id: 'a', title: 'A' }] })).rejects.toThrow(/Re-engagement/);
  });
});

describe('WhatsAppAdapter.sendDocument', () => {
  const fetchMock = jest.fn();
  beforeEach(() => {
    fetchMock.mockReset();
    global.fetch = fetchMock as never;
  });

  it('uploads the file to the number’s media store, then sends it by id with its name and caption', async () => {
    fetchMock.mockResolvedValueOnce(json({ id: 'MEDIA_9' })).mockResolvedValueOnce(json({ messages: [{ id: 'wamid.D' }] }));
    const result = await new WhatsAppAdapter(config as never).sendDocument({ to: '91', buffer: Buffer.from('%PDF-1.4'), filename: 'INV-42.pdf', mimeType: 'application/pdf', caption: 'Invoice INV-42' });
    expect(result).toEqual({ providerMessageId: 'wamid.D' });

    const [uploadUrl, upload] = fetchMock.mock.calls[0];
    expect(uploadUrl).toBe('https://graph.facebook.com/v20.0/123/media');
    expect(upload.headers).toEqual({ authorization: 'Bearer tok' });
    const form = upload.body as FormData;
    expect(form.get('messaging_product')).toBe('whatsapp');
    expect(form.get('type')).toBe('application/pdf');
    expect((form.get('file') as File).name).toBe('INV-42.pdf');

    const [sendUrl, send] = fetchMock.mock.calls[1];
    expect(sendUrl).toBe('https://graph.facebook.com/v20.0/123/messages');
    expect(JSON.parse(send.body)).toMatchObject({ to: '91', type: 'document', document: { id: 'MEDIA_9', filename: 'INV-42.pdf', caption: 'Invoice INV-42' } });
  });

  it('sends nothing when the upload fails', async () => {
    fetchMock.mockResolvedValueOnce(json({ error: { message: 'bad file' } }, false, 400));
    await expect(new WhatsAppAdapter(config as never).sendDocument({ to: '91', buffer: Buffer.from('x'), filename: 'a.pdf', mimeType: 'application/pdf' })).rejects.toThrow(/upload failed/i);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('leaves the caption out when there is none', async () => {
    fetchMock.mockResolvedValueOnce(json({ id: 'M' })).mockResolvedValueOnce(json({ messages: [{ id: 'w' }] }));
    await new WhatsAppAdapter(config as never).sendDocument({ to: '91', buffer: Buffer.from('x'), filename: 'a.pdf', mimeType: 'application/pdf' });
    expect(JSON.parse(fetchMock.mock.calls[1][1].body).document).toEqual({ id: 'M', filename: 'a.pdf' });
  });
});

describe('safeFilename', () => {
  it('removes path parts and control characters and keeps a name', () => {
    expect(safeFilename('../../etc/passwd')).toBe('.._.._etc_passwd');
    expect(safeFilename('PO\u0000-00042: Ravi/Traders.pdf')).toBe('PO_-00042_ Ravi_Traders.pdf');
    expect(safeFilename('   ')).toBe('document.pdf');
    expect(safeFilename('x'.repeat(500)).length).toBe(200);
  });
});

describe('WhatsAppAdapter.sendFlow', () => {
  const fetchMock = jest.fn();
  beforeEach(() => {
    fetchMock.mockReset();
    global.fetch = fetchMock as never;
  });
  const flow = { to: '91', body: 'Fill in the product details.', flowKey: 'add_product', flowId: '1234567890', token: 'tok-abc', cta: 'Add product', screen: 'ADD_PRODUCT', data: { init_name: 'Rice', categories: [{ id: 'General', title: 'General' }] } };

  it('opens the form on its first screen with the data we filled in, and no endpoint (navigate)', async () => {
    fetchMock.mockResolvedValueOnce(json({ messages: [{ id: 'wamid.F' }] }));
    await expect(new WhatsAppAdapter(config as never).sendFlow(flow)).resolves.toEqual({ providerMessageId: 'wamid.F' });
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body).toMatchObject({ to: '91', type: 'interactive', interactive: { type: 'flow', body: { text: 'Fill in the product details.' }, action: { name: 'flow' } } });
    const params = body.interactive.action.parameters;
    expect(params).toMatchObject({ flow_message_version: '3', flow_token: 'tok-abc', flow_id: '1234567890', flow_cta: 'Add product', flow_action: 'navigate' });
    expect(params.flow_action_payload.screen).toBe('ADD_PRODUCT');
    // As Meta's guide documents it: the data is a JSON object serialized as a string.
    expect(typeof params.flow_action_payload.data).toBe('string');
    // Starting values travel in init_values (the published form reads them from its Form), empty ones left out.
    expect(JSON.parse(params.flow_action_payload.data)).toEqual({ categories: flow.data.categories, init_values: { name: 'Rice' } });
    expect(params).not.toHaveProperty('mode');
  });

  it('opens a live form by asking the endpoint for its first screen (data_exchange), with no screen or data of ours', async () => {
    fetchMock.mockResolvedValueOnce(json({ messages: [{ id: 'wamid.L' }] }));
    await new WhatsAppAdapter(config as never).sendFlow({ ...flow, flowKey: 'purchase_order_v2', screen: 'ORDER', data: {}, live: true });
    const params = JSON.parse(fetchMock.mock.calls[0][1].body).interactive.action.parameters;
    expect(params).toMatchObject({ flow_token: 'tok-abc', flow_id: '1234567890', flow_action: 'data_exchange' });
    expect(params).not.toHaveProperty('flow_action_payload');
  });

  it('sends the unpublished version for testing when asked', async () => {
    fetchMock.mockResolvedValueOnce(json({ messages: [{ id: 'w' }] }));
    await new WhatsAppAdapter(config as never).sendFlow({ ...flow, mode: 'draft' });
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).interactive.action.parameters.mode).toBe('draft');
  });

  it('cuts the button text to Meta’s 30 characters, and refuses a form with no data', async () => {
    fetchMock.mockResolvedValueOnce(json({ messages: [{ id: 'w' }] }));
    await new WhatsAppAdapter(config as never).sendFlow({ ...flow, cta: 'x'.repeat(50) });
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).interactive.action.parameters.flow_cta).toHaveLength(30);
    fetchMock.mockClear();
    await expect(new WhatsAppAdapter(config as never).sendFlow({ ...flow, data: {} })).rejects.toThrow(/needs data/);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
