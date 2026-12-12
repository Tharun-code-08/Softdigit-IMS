import { ForbiddenException } from '@nestjs/common';
import { ReadToolsService } from './read-tools.service';

/** The business snapshot is written from this tool: without the overdue count the model filled the line itself. */
function overviewTool(customerAging: jest.Mock) {
  const tools = new Map<string, { handler: (ctx: unknown, input: unknown) => Promise<unknown> }>();
  const registry = { register: (tool: { name: string; handler: (ctx: unknown, input: unknown) => Promise<unknown> }) => tools.set(tool.name, tool) };
  const reports = { analyticsOverview: jest.fn().mockResolvedValue({ salesOrderCount: 2 }), customerAging };
  const none = {} as never;
  new ReadToolsService(registry as never, none, reports as never, none, none, none, none, none, none, none, none).onModuleInit();
  return () => tools.get('sales_overview')!.handler({ user: { id: 'u1' } }, {});
}

describe('sales_overview', () => {
  it('says how many invoices are overdue', async () => {
    const run = overviewTool(jest.fn().mockResolvedValue({ summary: { overdueInvoiceCount: 3 } }));
    expect(await run()).toEqual({ salesOrderCount: 2, overdueInvoiceCount: 3 });
  });

  it('leaves the count out when the person may not see that report, and does not hide other failures', async () => {
    expect(await overviewTool(jest.fn().mockRejectedValue(new ForbiddenException()))()).toEqual({ salesOrderCount: 2 });
    await expect(overviewTool(jest.fn().mockRejectedValue(new Error('db down')))()).rejects.toThrow('db down');
  });
});
