import type { UserChannelLink } from '@prisma/client';
import { DraftChoiceService } from './draft-choice.service';
import { CREATE_PRODUCT_TYPE } from './draft-choices';

const link = { id: 'l1', companyId: 'c1' } as UserChannelLink;

/** A product draft whose location and price are filled in one tap and one typed number. */
function setup() {
  const task = {
    id: 't1',
    type: CREATE_PRODUCT_TYPE,
    taskNumber: 12,
    companyId: 'c1',
    summary: 'Draft',
    payload: { sellingPrice: null as number | null, asks: [{ field: 'location', question: 'Which storage location?', options: [{ id: 'a', label: 'Rack A' }, { id: 'b', label: 'Back' }], chosen: null as unknown }] },
  };
  const tasks = { findPending: jest.fn(async () => task) };
  const catalog = {
    fillProductDraft: jest.fn(async (_u: unknown, _t: unknown, field: string, value: string | number) => {
      if (field === 'price') task.payload.sellingPrice = Number(value);
      else task.payload.asks[0]!.chosen = { id: value };
    }),
  };
  const links = { buildRequestUser: jest.fn().mockResolvedValue({ id: 'u1' }) };
  const service = new DraftChoiceService(links as never, tasks as never, {} as never, catalog as never, { isAvailable: () => false } as never);
  return { service, task, catalog };
}

describe('DraftChoiceService', () => {
  it('asks for each missing thing in turn, and offers Approve only at the end', async () => {
    const h = setup();
    const first = await h.service.offer('conv', { body: 'Draft', buttons: [{ id: 'approve #12', title: 'Approve' }] });
    expect(first.buttons?.map((b) => b.id)).toEqual(['pick #12 location a', 'pick #12 location b', 'cancel #12']);

    const second = await h.service.handle(link, 'conv', 'pick #12 location a', h.task as never);
    expect(second?.body).toContain('selling price');
    expect(second?.buttons?.map((b) => b.id)).toEqual(['cancel #12']);

    const last = await h.service.handle(link, 'conv', '₹45', h.task as never);
    expect(h.catalog.fillProductDraft).toHaveBeenLastCalledWith({ id: 'u1' }, h.task, 'price', 45);
    expect(last?.buttons?.map((b) => b.id)).toEqual(['approve #12', 'cancel #12']);
  });

  it('leaves other messages alone, and says when a tapped draft is gone', async () => {
    const h = setup();
    await expect(h.service.handle(link, 'conv', 'stock of rice', h.task as never)).resolves.toBeNull();
    await expect(h.service.handle(link, 'conv', 'pick #7 location a', h.task as never)).resolves.toEqual({ body: 'Task #7 is not waiting any more.' });
    expect(h.catalog.fillProductDraft).not.toHaveBeenCalled();
  });
});
