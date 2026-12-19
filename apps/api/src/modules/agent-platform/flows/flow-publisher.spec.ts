import { ADD_PRODUCT_FLOW_JSON } from './add-product.flow';
import { FLOW_CATALOGUE, FlowApiError, FlowPublisher, describeValidationError, selectForms, type FlowDefinition } from './flow-publisher';

const settings = { baseUrl: 'https://graph.facebook.com/v20.0/', token: 'tok', wabaId: 'waba-1' };
const reply = (body: unknown, status = 200) => ({ ok: status < 400, status, json: async () => body }) as Response;
const def: FlowDefinition = FLOW_CATALOGUE[0]!;

function publisher(...replies: Response[]) {
  const fetchMock = jest.fn();
  for (const r of replies) fetchMock.mockResolvedValueOnce(r);
  return { fetchMock, publisher: new FlowPublisher(settings, fetchMock as never) };
}

describe('selecting the forms of a run', () => {
  it('is every form with no names, and only those named with --only', () => {
    expect(selectForms(undefined)).toBe(FLOW_CATALOGUE);
    expect(selectForms([])).toBe(FLOW_CATALOGUE);
    expect(selectForms(['supplier_return_v2', 'goods_issue_v2']).map((d) => d.key)).toEqual(['goods_issue_v2', 'supplier_return_v2']);
  });

  it('refuses a name that is not a form, so a typo never means "all of them" or "none"', () => {
    expect(() => selectForms(['goods_issue_v3'])).toThrow(/No such form: goods_issue_v3/);
  });
});

describe('the catalogue', () => {
  it('names every form, with the setting that holds its Flow id', () => {
    expect(FLOW_CATALOGUE.map((d) => [d.key, d.idSetting])).toEqual([
      ['add_product', 'WHATSAPP_FLOW_ADD_PRODUCT_ID'],
      ['edit_product', 'WHATSAPP_FLOW_EDIT_PRODUCT_ID'],
      ['purchase_order', 'WHATSAPP_FLOW_PURCHASE_ORDER_ID'],
      ['sales_order', 'WHATSAPP_FLOW_SALES_ORDER_ID'],
      ['invoice', 'WHATSAPP_FLOW_INVOICE_ID'],
      ['stock_transfer', 'WHATSAPP_FLOW_STOCK_TRANSFER_ID'],
      ['write_off', 'WHATSAPP_FLOW_WRITE_OFF_ID'],
      ['stock_count', 'WHATSAPP_FLOW_STOCK_COUNT_ID'],
      ['customer_return', 'WHATSAPP_FLOW_CUSTOMER_RETURN_ID'],
      ['supplier_return', 'WHATSAPP_FLOW_SUPPLIER_RETURN_ID'],
      ['fill_draft', 'WHATSAPP_FLOW_FILL_DRAFT_ID'],
      ['receive_goods', 'WHATSAPP_FLOW_RECEIVE_GOODS_ID'],
      ['purchase_order_v2', 'WHATSAPP_FLOW_PURCHASE_ORDER_V2_ID'],
      ['goods_issue_v2', 'WHATSAPP_FLOW_GOODS_ISSUE_V2_ID'],
      ['supplier_return_v2', 'WHATSAPP_FLOW_SUPPLIER_RETURN_V2_ID'],
    ]);
    expect(new Set(FLOW_CATALOGUE.map((d) => d.name)).size).toBe(FLOW_CATALOGUE.length);
    for (const d of FLOW_CATALOGUE) expect(d.name).toMatch(/^softdigit_[a-z_]+_v\d+$/);
  });
});

describe('FlowPublisher.create', () => {
  it('creates a draft with the Flow JSON as a string, in the platform’s business account', async () => {
    const h = publisher(reply({ id: 'flow-9', success: true, validation_errors: [] }));
    await expect(h.publisher.create(def)).resolves.toEqual({ flowId: 'flow-9', validationErrors: [] });
    const [url, init] = h.fetchMock.mock.calls[0];
    expect(url).toBe('https://graph.facebook.com/v20.0/waba-1/flows');
    expect(init).toMatchObject({ method: 'POST', headers: { authorization: 'Bearer tok', 'content-type': 'application/json' } });
    const body = JSON.parse(init.body);
    expect(body).toMatchObject({ name: 'softdigit_add_product_v1', categories: ['OTHER'] });
    expect(typeof body.flow_json).toBe('string');
    expect(JSON.parse(body.flow_json)).toEqual(ADD_PRODUCT_FLOW_JSON);
    expect(body).not.toHaveProperty('publish');
  });

  it('hands back what Meta found wrong', async () => {
    const errors = [{ error: 'INVALID_PROPERTY_VALUE', message: 'Invalid value found for property type.', pointers: [{ path: 'screens[0].layout.children[0].type' }] }];
    const out = await publisher(reply({ id: 'flow-9', validation_errors: errors })).publisher.create(def);
    expect(out.validationErrors).toEqual(errors);
  });

  it('refuses an answer with no Flow id, and says Meta’s own words when it refuses', async () => {
    await expect(publisher(reply({ success: true })).publisher.create(def)).rejects.toThrow(/did not return a Flow id/);
    await expect(publisher(reply({ error: { message: 'Invalid OAuth access token' } }, 401)).publisher.create(def)).rejects.toThrow(/401.*Invalid OAuth access token/);
  });
});

describe('FlowPublisher.updateJson, publish and status', () => {
  it('replaces the draft’s JSON as a file upload named flow.json', async () => {
    const h = publisher(reply({ success: true, validation_errors: [] }));
    await expect(h.publisher.updateJson('flow-9', ADD_PRODUCT_FLOW_JSON)).resolves.toEqual([]);
    const [url, init] = h.fetchMock.mock.calls[0];
    expect(url).toBe('https://graph.facebook.com/v20.0/flow-9/assets');
    // No content-type: fetch sets the multipart boundary itself.
    expect(init.headers).toEqual({ authorization: 'Bearer tok' });
    const form = init.body as FormData;
    expect(form.get('name')).toBe('flow.json');
    expect(form.get('asset_type')).toBe('FLOW_JSON');
    expect((form.get('file') as File).name).toBe('flow.json');
    expect(JSON.parse(await (form.get('file') as File).text())).toEqual(ADD_PRODUCT_FLOW_JSON);
  });

  it('publishes, and refuses when Meta does not say it worked', async () => {
    const h = publisher(reply({ success: true }));
    await expect(h.publisher.publish('flow-9')).resolves.toBeUndefined();
    expect(h.fetchMock.mock.calls[0][0]).toBe('https://graph.facebook.com/v20.0/flow-9/publish');
    await expect(publisher(reply({ success: false })).publisher.publish('flow-9')).rejects.toBeInstanceOf(FlowApiError);
  });

  it('reads the name and status', async () => {
    const h = publisher(reply({ name: 'softdigit_add_product_v1', status: 'DRAFT' }));
    await expect(h.publisher.status('flow-9')).resolves.toEqual({ name: 'softdigit_add_product_v1', status: 'DRAFT' });
    expect(h.fetchMock.mock.calls[0][0]).toBe('https://graph.facebook.com/v20.0/flow-9?fields=name,status');
  });

  it('puts a Flow id into the path safely', async () => {
    const h = publisher(reply({ success: true }));
    await h.publisher.publish('../../me');
    expect(h.fetchMock.mock.calls[0][0]).toBe('https://graph.facebook.com/v20.0/..%2F..%2Fme/publish');
  });
});

describe('FlowPublisher.run', () => {
  it('creates when there is no Flow id yet, and leaves it a draft unless asked to publish', async () => {
    const h = publisher(reply({ id: 'flow-9', validation_errors: [] }));
    await expect(h.publisher.run(def, undefined, false)).resolves.toEqual({ flowId: 'flow-9', validationErrors: [], published: false });
    expect(h.fetchMock).toHaveBeenCalledTimes(1);
  });

  it('updates the draft when its id is known, then publishes when asked and Meta found nothing', async () => {
    const h = publisher(reply({ success: true, validation_errors: [] }), reply({ success: true }));
    await expect(h.publisher.run(def, 'flow-3', true)).resolves.toEqual({ flowId: 'flow-3', validationErrors: [], published: true });
    expect(h.fetchMock.mock.calls.map((c) => c[0])).toEqual(['https://graph.facebook.com/v20.0/flow-3/assets', 'https://graph.facebook.com/v20.0/flow-3/publish']);
  });

  it('does not publish while Meta still finds problems', async () => {
    const h = publisher(reply({ success: true, validation_errors: [{ error: 'MISSING_PROPERTY', message: 'x' }] }));
    const out = await h.publisher.run(def, 'flow-3', true);
    expect(out).toMatchObject({ published: false, validationErrors: [{ error: 'MISSING_PROPERTY' }] });
    expect(h.fetchMock).toHaveBeenCalledTimes(1);
  });

  it('never uploads JSON that breaks the limits Meta documents', async () => {
    const broken = JSON.parse(JSON.stringify(ADD_PRODUCT_FLOW_JSON));
    broken.screens[0].layout.children[2].label = 'A label that is much too long';
    const h = publisher();
    await expect(h.publisher.run({ ...def, json: broken }, undefined, false)).rejects.toThrow(/breaks Meta’s documented limits[\s\S]*label/);
    expect(h.fetchMock).not.toHaveBeenCalled();
  });
});

describe('describeValidationError', () => {
  it('says what and where', () => {
    expect(describeValidationError({ error: 'INVALID_PROPERTY_VALUE', message: 'Bad type.', pointers: [{ path: 'screens[0].layout' }] })).toBe('INVALID_PROPERTY_VALUE at screens[0].layout: Bad type.');
    expect(describeValidationError({ error: 'X', message: 'm', line_start: 12 })).toBe('X at line 12: m');
    expect(describeValidationError({})).toBe('error:');
  });
});

describe('a form served live (the Flow endpoint)', () => {
  const live = FLOW_CATALOGUE.find((d) => d.key === 'purchase_order_v2')!;
  const withEndpoint = (...replies: Response[]) => {
    const fetchMock = jest.fn();
    for (const r of replies) fetchMock.mockResolvedValueOnce(r);
    return { fetchMock, publisher: new FlowPublisher({ ...settings, endpointUri: 'https://api.example.test/api/v1/agent-platform/whatsapp/flow-endpoint' }, fetchMock as never) };
  };

  it('is marked live, and the other forms are not', () => {
    expect(live.live).toBe(true);
    expect(FLOW_CATALOGUE.filter((d) => d.live).map((d) => d.key)).toEqual(['purchase_order_v2', 'goods_issue_v2', 'supplier_return_v2']);
  });

  it('puts the endpoint’s address on a new Flow, and only on a live one', async () => {
    const h = withEndpoint(reply({ id: 'flow-1', validation_errors: [] }), reply({ id: 'flow-2', validation_errors: [] }));
    await h.publisher.create(live);
    await h.publisher.create(def);
    expect(JSON.parse(h.fetchMock.mock.calls[0][1].body).endpoint_uri).toBe('https://api.example.test/api/v1/agent-platform/whatsapp/flow-endpoint');
    expect(JSON.parse(h.fetchMock.mock.calls[1][1].body)).not.toHaveProperty('endpoint_uri');
  });

  it('sets the address on an existing Flow before uploading its JSON, so Meta can validate a Flow that declares an endpoint', async () => {
    const h = withEndpoint(reply({ success: true }), reply({ success: true, validation_errors: [] }));
    await h.publisher.run(live, 'flow-7', false);
    expect(h.fetchMock.mock.calls.map((c) => c[0])).toEqual(['https://graph.facebook.com/v20.0/flow-7', 'https://graph.facebook.com/v20.0/flow-7/assets']);
    expect(JSON.parse(h.fetchMock.mock.calls[0][1].body)).toEqual({ endpoint_uri: 'https://api.example.test/api/v1/agent-platform/whatsapp/flow-endpoint' });
  });

  it('refuses to put a live form at Meta without the endpoint’s address, and touches nothing', async () => {
    const h = publisher();
    await expect(h.publisher.run(live, undefined, false)).rejects.toThrow('WHATSAPP_FLOW_ENDPOINT_URL');
    expect(h.fetchMock).not.toHaveBeenCalled();
  });
});
