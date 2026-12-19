import { Injectable, OnModuleInit } from '@nestjs/common';
import type { RequestUser } from '@/common/types/request-user';
import { CustomersService } from '@/modules/customers/customers.service';
import { UpdateCustomerDto } from '@/modules/customers/dto/update-customer.dto';
import { SuppliersService } from '@/modules/suppliers/suppliers.service';
import { UpdateSupplierDto } from '@/modules/suppliers/dto/update-supplier.dto';
import { AgentTaskService } from '../../../tasks/agent-task.service';
import { TaskExecutorService } from '../../../tasks/task-executor.service';
import { validateAsDto } from '../../../tasks/validate-payload';
import { ToolRegistry, type AgentToolContext } from '../tool-registry';

export const UPDATE_CUSTOMER = 'partner.update_customer';
export const UPDATE_SUPPLIER = 'partner.update_supplier';

/** Tool input key → [DTO field, words]. Bank details and credit limits are deliberately not here. */
const CUSTOMER_FIELDS: Record<string, [string, string]> = {
  new_name: ['customerName', 'Name'],
  phone: ['phone', 'Phone'],
  email: ['email', 'Email'],
  street: ['street', 'Address'],
  city: ['city', 'City'],
  state: ['state', 'State'],
  postal_code: ['postalCode', 'PIN code'],
  tax_id: ['taxId', 'GSTIN'],
  payment_terms: ['paymentTerms', 'Payment terms'],
};
const SUPPLIER_FIELDS: Record<string, [string, string]> = {
  new_name: ['supplierName', 'Name'],
  contact_person: ['contactPerson', 'Contact person'],
  ...Object.fromEntries(Object.entries(CUSTOMER_FIELDS).filter(([key]) => key !== 'new_name')),
};

type Partner = Record<string, unknown> & { id: string };
type Kind = 'customer' | 'supplier';

const fieldSchema = (fields: Record<string, [string, string]>) =>
  Object.fromEntries(Object.entries(fields).map(([key, [, label]]) => [key, { type: 'string', description: `New ${label.toLowerCase()}` }]));

/** The changes asked for, as DTO fields, with old → new lines for the card. Unchanged values are left out. */
export function partnerChanges(
  current: Record<string, unknown>,
  input: Record<string, unknown>,
  fields: Record<string, [string, string]>,
): { changes: Record<string, string>; lines: string[] } {
  const changes: Record<string, string> = {};
  const lines: string[] = [];
  for (const [key, [field, label]] of Object.entries(fields)) {
    const raw = input[key];
    if (typeof raw !== 'string' || !raw.trim()) continue;
    const value = raw.trim().slice(0, field === 'street' ? 500 : 150);
    const before = typeof current[field] === 'string' ? (current[field] as string) : '';
    if (before.trim().toLowerCase() === value.toLowerCase()) continue;
    changes[field] = value;
    lines.push(`${label}: ${before ? `${before} → ` : ''}${value}`);
  }
  return { changes, lines };
}

/**
 * AI-4: change a customer's or supplier's details (name, contact, address, GSTIN, payment terms). Drafts only;
 * approving runs CustomersService.update / SuppliersService.update as the approving user, with the same permission as
 * the PATCH route. Bank details and credit limits are not offered: those changes go through their own screens.
 */
@Injectable()
export class PartnerUpdateToolsService implements OnModuleInit {
  constructor(
    private readonly registry: ToolRegistry,
    private readonly executor: TaskExecutorService,
    private readonly tasks: AgentTaskService,
    private readonly customers: CustomersService,
    private readonly suppliers: SuppliersService,
  ) {}

  onModuleInit(): void {
    this.registry.register({
      name: 'update_customer',
      id: UPDATE_CUSTOMER,
      description:
        'Draft a change to an existing customer’s details for the user to approve. This does NOT change it. Required: ' +
        'customer (exact name or code). Give only the fields that change. Credit limits are changed on the customer page.',
      inputSchema: {
        type: 'object',
        properties: { customer: { type: 'string', description: 'Exact customer name or code' }, ...fieldSchema(CUSTOMER_FIELDS) },
        required: ['customer'],
      },
      requiredPermission: 'shop:write',
      featureFlag: 'sales',
      requiredModule: 'customers',
      version: 1,
      confirmationRequired: true,
      costLevel: 'low',
      auditRequired: true,
      handler: (ctx, input) => this.draft(ctx, input, 'customer'),
    });

    this.registry.register({
      name: 'update_supplier',
      id: UPDATE_SUPPLIER,
      description:
        'Draft a change to an existing supplier’s details for the user to approve. This does NOT change it. Required: ' +
        'supplier (exact name or code). Give only the fields that change. Bank details are changed on the supplier page.',
      inputSchema: {
        type: 'object',
        properties: { supplier: { type: 'string', description: 'Exact supplier name or code' }, ...fieldSchema(SUPPLIER_FIELDS) },
        required: ['supplier'],
      },
      requiredPermission: 'supplier:write',
      featureFlag: 'purchase',
      requiredModule: 'suppliers',
      version: 1,
      confirmationRequired: true,
      costLevel: 'low',
      auditRequired: true,
      handler: (ctx, input) => this.draft(ctx, input, 'supplier'),
    });

    this.executor.registerRunner({
      name: UPDATE_CUSTOMER,
      run: async (user, payload) => {
        const p = payload as { id: string; changes: Record<string, unknown> };
        return this.customers.update(user, p.id, await validateAsDto(UpdateCustomerDto, p.changes));
      },
      verify: (result) => {
        if (!(result as { id?: string })?.id) throw new Error('Updating the customer returned an unexpected result');
      },
      describe: (result) => `✅ Customer *${(result as { customerName?: string }).customerName ?? ''}* updated.`,
    });

    this.executor.registerRunner({
      name: UPDATE_SUPPLIER,
      run: async (user, payload) => {
        const p = payload as { id: string; changes: Record<string, unknown> };
        return this.suppliers.update(user, p.id, await validateAsDto(UpdateSupplierDto, p.changes));
      },
      verify: (result) => {
        if (!(result as { id?: string })?.id) throw new Error('Updating the supplier returned an unexpected result');
      },
      describe: (result) => `✅ Supplier *${(result as { supplierName?: string }).supplierName ?? ''}* updated.`,
    });
  }

  private async draft(ctx: AgentToolContext, input: Record<string, unknown>, kind: Kind): Promise<unknown> {
    if (!ctx.conversationId || !ctx.companyId) throw new Error('Changes can only be drafted in a chat conversation');
    const query = typeof input[kind] === 'string' ? (input[kind] as string).trim() : '';
    if (!query) return { clarify: `Ask which ${kind} to change (name or code).` };
    const found = await this.find(ctx.user, kind, query);
    if (found === 'many') return { clarify: `More than one ${kind} matches "${query}". Ask for the exact name or code.` };
    if (!found) return { clarify: `No ${kind} named "${query}" was found. Ask the user to check the name.` };

    const current = kind === 'customer' ? await this.customers.get(ctx.user, found.id) : await this.suppliers.get(ctx.user, found.id);
    const { changes, lines } = partnerChanges(current as Record<string, unknown>, input, kind === 'customer' ? CUSTOMER_FIELDS : SUPPLIER_FIELDS);
    if (!lines.length) return { clarify: `Nothing would change: ask what to change on this ${kind}.` };
    const name = String((current as Record<string, unknown>)[kind === 'customer' ? 'customerName' : 'supplierName'] ?? query);
    const type = kind === 'customer' ? UPDATE_CUSTOMER : UPDATE_SUPPLIER;
    const task = await this.tasks.createDraft({
      companyId: ctx.companyId,
      conversationId: ctx.conversationId,
      requestedById: ctx.user.id,
      originTurnId: ctx.turnId,
      type,
      payload: { id: found.id, changes },
      summary: [`✏️ *Change ${kind} ${name}*`, ...lines, '', `Reply *approve* to save, *cancel* to discard, or tell me what to change.`].join('\n'),
      steps: [type],
    });
    return {
      task_number: task.taskNumber,
      status: task.status,
      summary: task.summary,
      note: 'Draft created. The user must approve it before anything changes.',
    };
  }

  /** One customer or supplier by exact name or code. */
  private async find(user: RequestUser, kind: Kind, query: string): Promise<Partner | 'many' | null> {
    const result = kind === 'customer' ? await this.customers.list(user, { search: query, take: 10 } as never) : await this.suppliers.list(user, { search: query, take: 10 });
    const rows = ((result as { data?: Partner[] }).data ?? []) as Partner[];
    const q = query.toLowerCase();
    const nameKey = kind === 'customer' ? 'customerName' : 'supplierName';
    const codeKey = kind === 'customer' ? 'customerCode' : 'supplierCode';
    const exact = rows.filter((r) => String(r[nameKey] ?? '').toLowerCase() === q || String(r[codeKey] ?? '').toLowerCase() === q);
    if (exact.length > 1) return 'many';
    return exact[0] ?? null;
  }
}
