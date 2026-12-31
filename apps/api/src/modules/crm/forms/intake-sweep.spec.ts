import { MetaGraphError } from '../../whatsapp-business/meta-graph.client';
import { IntakeService } from './intake.service';

/** The one sweep works for every company, so Meta must not be able to hold it up. */
describe('working through what waits, with Meta slow or refusing', () => {
  const row = (id: string, via: string) => ({ id, companyId: `co-${id}`, via, attempts: 0 });

  async function swept(waiting: ReturnType<typeof row>[], read: (id: string) => Promise<void>) {
    const done: string[] = [];
    const failed: string[] = [];
    const counted: object[] = [];
    const prisma = {
      crmSubmission: {
        // As the database would: the oldest of those asked for, no more than asked.
        findMany: async ({ where, take }: { where: { via?: string | { not: string } }; take: number }) =>
          waiting.filter((one) => (typeof where.via === 'string' ? one.via === where.via : where.via ? one.via !== where.via.not : true)).slice(0, take),
        updateMany: async ({ where }: { where: { id: string } }) => {
          failed.push(where.id);
          counted.push(where);
        },
      },
      $transaction: async () => undefined,
    };
    const setups = { live: async () => ({ document: {} }) };
    const asked: string[] = [];
    const metaLeads = {
      read: async (id: string) => {
        asked.push(id);
        await read(id);
      },
    };
    prisma.$transaction = async () => void done.push(current);
    let current = '';
    setups.live = async (companyId?: string) => {
      current = String(companyId).replace('co-', '');
      return { document: {} };
    };
    const service = new IntakeService(prisma as never, setups as never, {} as never, {} as never, {} as never, {} as never, {} as never, metaLeads as never, {} as never);
    await service.sweep();
    return { asked, done, failed, counted };
  }

  it('does the other leads before it asks Meta for any', async () => {
    const order: string[] = [];
    const { done } = await swept([row('m1', 'META'), row('f1', 'FORM'), row('h1', 'HOOK')], async (id) => void order.push(id));
    expect(done).toEqual(['f1', 'h1', 'm1']);
  });

  it('asks for no further lead when Meta does not answer, and leaves those untried', async () => {
    const { asked, done, failed } = await swept([row('m1', 'META'), row('m2', 'META'), row('f1', 'FORM')], async () => {
      throw new MetaGraphError('Meta did not answer in time', 504);
    });
    expect({ asked, done, failed }).toEqual({ asked: ['m1'], done: ['f1'], failed: ['m1'] });
  });

  it('reaches the other leads however many of Meta\'s wait', async () => {
    const many = Array.from({ length: 600 }, (_, at) => row(`m${at}`, 'META'));
    const { done } = await swept([...many, row('f1', 'FORM')], async () => {
      throw new MetaGraphError('Meta did not answer in time', 504);
    });
    expect(done).toEqual(['f1']);
  });

  it('counts a failed try only if no other worker counted it meanwhile', async () => {
    const { counted } = await swept([row('m1', 'META')], async () => {
      throw new Error('no');
    });
    expect(counted).toEqual([{ id: 'm1', state: 'NEW', attempts: 0 }]);
  });

  it('goes on to the next when Meta refuses just this one', async () => {
    const { asked, failed } = await swept([row('m1', 'META'), row('m2', 'META')], async () => {
      throw new MetaGraphError('Error validating access token', 401, 190);
    });
    expect({ asked, failed }).toEqual({ asked: ['m1', 'm2'], failed: ['m1', 'm2'] });
  });
});
