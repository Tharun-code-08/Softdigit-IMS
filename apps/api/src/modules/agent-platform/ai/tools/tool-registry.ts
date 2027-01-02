import { Injectable, Logger } from '@nestjs/common';
import type { RequestUser } from '@/common/types/request-user';
import type { ModuleKey } from '@/common/config/module-registry';
import type { AiToolDef } from '../provider/ai-provider.interface';
import { holdsPermission } from '@/common/auth/permission-catalog';
import type { LookedUpRecord } from '../answer-records';
import { looksLikeShopId } from './shop-ref';

/**
 * Immutable per-turn execution context (Phase 3). Read tools only need `user`;
 * write tools additionally need the conversation to attach drafted tasks to.
 * Built once per turn by the orchestrator — handlers never receive ad-hoc params.
 */
export type AgentToolContext = Readonly<{
  user: RequestUser;
  /** Set when the turn originates from a chat conversation (Phase 3 write tools require it). */
  companyId?: string;
  conversationId?: string;
  linkId?: string;
  /** Stable turn identifier persisted as draft provenance when a tool creates a task. */
  turnId?: string;
  /**
   * What was written in this chat, oldest first and with the message being answered, without the text read from papers. For what a tool may
   * take only from the person, and never from the model's word. Absent: nothing is known to have been said.
   */
  said?: Readonly<{ person: readonly string[]; assistant: readonly string[] }>;
  /** Cooperative cancellation from the caller and the tool timeout; handlers may ignore it. */
  signal?: AbortSignal;
}>;

/**
 * Feature-flag buckets a tool belongs to (AiSettings.featureFlags keys).
 * A tenant can switch off a whole assistant area with one flag.
 */
export type AgentFeatureFlag = 'stock' | 'sales' | 'purchase';

export type AgentTool = {
  /** Wire name sent to the AI provider (charset-safe: letters/digits/_/-). */
  name: string;
  /**
   * Canonical `domain.action` id (Phase 3 namespacing), e.g. "purchase.create_po".
   * Defaults to `name` — Phase 2 read tools keep their original names as aliases.
   */
  id?: string;
  description: string;
  /** JSON Schema for the tool input (passed to the AI provider verbatim). */
  inputSchema: Record<string, unknown>;
  /** Existing ERP permission; tool is hidden without it. A list means any one of them (like @RequireAnyPermission). */
  requiredPermission?: string | readonly string[];
  /** Left out only by a tool that serves several areas and whose targets each check their own (editing a draft). */
  featureFlag?: AgentFeatureFlag;
  /** Business module re-checked when a drafted task is approved or retried. */
  requiredModule?: ModuleKey;
  /** Phase 3 metadata. */
  version?: number;
  /** Tool drafts a business action that requires explicit user approval. */
  confirmationRequired?: boolean;
  costLevel?: 'low' | 'medium' | 'high';
  /** Execution must leave an AuditLog trail (enforced by the underlying service). */
  auditRequired?: boolean;
  /**
   * Moves money (AI-4): approving it in the phone app needs a fresh step-up pass (fingerprint / face / PIN), the
   * same as the REST route it mirrors (@RequireStepUp). WhatsApp cannot give one, so the tool is not offered there
   * and a text "approve" never runs it.
   */
  stepUp?: boolean;
  /** Hard to undo: approving this tool's draft in the phone app asks for the fingerprint (`true`, or by what the draft holds). */
  phoneConfirm?: boolean | ((payload: unknown) => boolean);
  /**
   * Whether the company has what the tool reads, when that is not decided by a permission: a module that can be off.
   * Checked by `offeredTo`; the handler refuses by itself too.
   */
  available?: (user: RequestUser) => Promise<boolean>;
  /** The records in what the handler returned: the app links those that the answer names. */
  records?: (value: unknown) => LookedUpRecord[];
  handler: (ctx: AgentToolContext, input: Record<string, unknown>) => Promise<unknown>;
};

/** Whether the phone app asks for the fingerprint before a draft of this tool, holding `payload`, is approved. */
export function asksPhoneConfirm(tool: Pick<AgentTool, 'phoneConfirm'> | undefined, payload: unknown): boolean {
  const mark = tool?.phoneConfirm;
  return typeof mark === 'function' ? mark(payload) : mark === true;
}

const NO_STORE = /^\s*(?:default|(?:my|own|home|this|current)(?:\s+(?:store|shop|warehouse))?|unknown|null|none|n\/a)?\s*$/i;

/**
 * Declarative tool registry — adding an assistant capability is registering a
 * tool, never an `if/else` in the orchestrator. Tools map 1:1 onto existing
 * ERP services and run with the linked user's scope, so tenant isolation and
 * permissions are enforced by the same code paths as the API. Write tools
 * (Phase 3) never execute directly: they draft an AgentTask for approval.
 */
@Injectable()
export class ToolRegistry {
  private readonly logger = new Logger(ToolRegistry.name);
  private readonly tools = new Map<string, AgentTool>();
  /** Canonical `domain.action` id → tool (aliases the wire name). */
  private readonly byId = new Map<string, AgentTool>();
  /** Turns a store name into the id of one of the person's stores (set once ShopsService is up; see ShopRefService). */
  private shopResolver: ((user: RequestUser, name: string) => Promise<string>) | null = null;

  setShopResolver(resolver: (user: RequestUser, name: string) => Promise<string>): void {
    this.shopResolver = resolver;
  }

  /**
   * The input with a store name in `shop_id` replaced by that store's id. An id, no `shop_id`, or a tool without the
   * argument is left as it is. Throws (to the model, as a tool error) when the name means no store or several.
   */
  async resolveShopRefs(tool: AgentTool, user: RequestUser, input: Record<string, unknown>): Promise<Record<string, unknown>> {
    const value = input.shop_id;
    const takesShop = Boolean((tool.inputSchema.properties as Record<string, unknown> | undefined)?.shop_id);
    // "default", "my store": no store was named, so the person's own is used, as when it is left out.
    if (takesShop && typeof value === 'string' && NO_STORE.test(value)) {
      const { shop_id: _none, ...rest } = input;
      return rest;
    }
    if (!this.shopResolver || !takesShop || typeof value !== 'string' || !value.trim() || looksLikeShopId(value)) return input;
    return { ...input, shop_id: await this.shopResolver(user, value) };
  }

  register(tool: AgentTool): void {
    const id = tool.id ?? tool.name;
    if (this.tools.has(tool.name) || this.byId.has(tool.name)) {
      throw new Error(`Agent tool "${tool.name}" is already registered`);
    }
    if (this.byId.has(id) || this.tools.has(id)) {
      throw new Error(`Agent tool id "${id}" is already registered`);
    }
    this.tools.set(tool.name, tool);
    this.byId.set(id, tool);
    this.logger.log(`Registered agent tool ${tool.name}${tool.id ? ` (${tool.id})` : ''}`);
  }

  /** Resolve by wire name or canonical `domain.action` id. */
  get(nameOrId: string): AgentTool | undefined {
    return this.tools.get(nameOrId) ?? this.byId.get(nameOrId);
  }

  /** The permission this user lacks for the tool (for messages), or null when they may use it. */
  static missingPermission(user: RequestUser, tool: Pick<AgentTool, 'requiredPermission'> | undefined): string | null {
    const required = tool?.requiredPermission;
    if (!required) return null;
    const any = typeof required === 'string' ? [required] : required;
    if (any.some((permission) => holdsPermission(user.permissions, permission))) return null;
    return any.join(' or ');
  }

  /** Tools visible to this user under the tenant's feature flags. */
  listFor(user: RequestUser, featureFlags: Record<string, boolean>): AgentTool[] {
    return [...this.tools.values()].filter((tool) => {
      if (tool.featureFlag && featureFlags[tool.featureFlag] === false) return false;
      return ToolRegistry.missingPermission(user, tool) === null;
    });
  }

  /** `listFor`, without the tools of what the company has switched off: what a turn offers the model. */
  async offeredTo(user: RequestUser, featureFlags: Record<string, boolean>): Promise<AgentTool[]> {
    const tools = this.listFor(user, featureFlags);
    const checks = new Set(tools.flatMap((tool) => (tool.available ? [tool.available] : [])));
    const closed = new Set<AgentTool['available']>();
    for (const check of checks) {
      const open = await check(user).catch((error: unknown) => {
        this.logger.warn(`Tools left out, their check failed: ${error instanceof Error ? error.message : String(error)}`);
        return false;
      });
      if (!open) closed.add(check);
    }
    return tools.filter((tool) => !tool.available || !closed.has(tool.available));
  }

  toDefs(tools: AgentTool[]): AiToolDef[] {
    return tools.map(({ name, description, inputSchema }) => ({
      name,
      description,
      inputSchema,
    }));
  }
}
