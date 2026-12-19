import { CustomerReturnAnswerHandler, StockCountAnswerHandler, SupplierReturnAnswerHandler } from './list-document-handlers';

const link = { id: 'link1', companyId: 'c1' };
const user = { id: 'u1', companyId: 'c1' };

function build(live?: { open: jest.Mock }) {
  const form = { open: jest.fn().mockResolvedValue({ body: 'single-screen form' }) };
  const forms = { register: jest.fn(), registerOpener: jest.fn() };
  const handler = new SupplierReturnAnswerHandler({} as never, {} as never, {} as never, form as never, forms as never, live as never);
  handler.onModuleInit();
  const opener = forms.registerOpener.mock.calls[0]![1] as (o: unknown) => Promise<unknown>;
  return { form, forms, opener: () => opener({ link, user, conversationId: 'conv1' }) };
}

describe('"Return to supplier" opens the live form only when it is on', () => {
  it('opens the live form when it is offered', async () => {
    const live = { open: jest.fn().mockResolvedValue({ body: 'live form' }) };
    const { opener, form, forms } = build(live);
    expect(forms.registerOpener).toHaveBeenCalledWith('supplier_return', expect.any(Function));
    expect(await opener()).toEqual({ body: 'live form' });
    expect(live.open).toHaveBeenCalledWith(link, user, 'conv1');
    expect(form.open).not.toHaveBeenCalled();
  });

  it('opens the single-screen form, exactly as before, when the live one is off for this person', async () => {
    const live = { open: jest.fn().mockResolvedValue(null) };
    const { opener, form } = build(live);
    expect(await opener()).toEqual({ body: 'single-screen form' });
    expect(form.open).toHaveBeenCalledWith('supplier_return', link, user, 'conv1');
  });

  it('opens the single-screen form when there is no live form at all', async () => {
    const { opener, form } = build(undefined);
    expect(await opener()).toEqual({ body: 'single-screen form' });
    expect(form.open).toHaveBeenCalledTimes(1);
  });

  it('leaves the stock count and customer return forms as they were', async () => {
    for (const Handler of [StockCountAnswerHandler, CustomerReturnAnswerHandler]) {
      const form = { open: jest.fn().mockResolvedValue({ body: 'single-screen form' }) };
      const forms = { register: jest.fn(), registerOpener: jest.fn() };
      const handler = new Handler({} as never, {} as never, {} as never, form as never, forms as never);
      handler.onModuleInit();
      expect(await (forms.registerOpener.mock.calls[0]![1] as (o: unknown) => Promise<unknown>)({ link, user, conversationId: 'conv1' })).toEqual({ body: 'single-screen form' });
    }
  });
});
