import { Injectable, Logger } from '@nestjs/common';
import type { RequestUser } from '@/common/types/request-user';
import type { AiToolDef } from '../provider/ai-provider.interface';

/** Subset of JSON Schema the tools declare. */
type InputSchemaProp = {
  type?: string;
  enum?: string[];
  minLength?: number;
  maxLength?: number;
  minimum?: number;
  maximum?: number;
  /** JSON-Schema exclusives: the value must be strictly greater/less. */
  exclusiveMinimum?: number;
  exclusiveMaximum?: number;
  minItems?: number;
  maxItems?: number;
  items?: InputSchemaProp;
  properties?: Record<string, InputSchemaProp>;
  required?: string[];
};

function schemaViolations(key: string, value: unknown, prop: InputSchemaProp): string[] {
  return violationsFor(`"${key}"`, value, prop);
}

function violationsFor(path: string, value: unknown, prop: InputSchemaProp): string[] {
  const violations: string[] = [];
  switch (prop.type) {
    case 'string': {
      if (typeof value !== 'string') {
        violations.push(`${path} must be a string`);
        return violations;
      }
      if (prop.minLength !== undefined && value.length < prop.minLength) {
        violations.push(`${path} is shorter than minLength ${prop.minLength}`);
      }
      if (prop.maxLength !== undefined && value.length > prop.maxLength) {
        violations.push(`${path} is longer than maxLength ${prop.maxLength}`);
      }
      break;
    }
    case 'number':
    case 'integer': {
      if (typeof value !== 'number' || !Number.isFinite(value)) {
        violations.push(`${path} must be a number`);
        return violations;
      }
      if (prop.type === 'integer' && !Number.isInteger(value)) {
        violations.push(`${path} must be an integer`);
      }
      if (prop.minimum !== undefined && value < prop.minimum) {
        violations.push(`${path} is below minimum ${prop.minimum}`);
      }
      if (prop.maximum !== undefined && value > prop.maximum) {
        violations.push(`${path} is above maximum ${prop.maximum}`);
      }
      // Strict JSON-Schema exclusive bounds (negative/exclusive quantities
      // must be refused at the boundary, PR-8 priority 5).
      if (prop.exclusiveMinimum !== undefined && value <= prop.exclusiveMinimum) {
        violations.push(`${path} must be greater than ${prop.exclusiveMinimum}`);
      }
      if (prop.exclusiveMaximum !== undefined && value >= prop.exclusiveMaximum) {
        violations.push(`${path} must be less than ${prop.exclusiveMaximum}`);
      }
      break;
    }
    case 'boolean': {
      if (typeof value !== 'boolean') violations.push(`${path} must be a boolean`);
      break;
    }
    case 'array': {
      if (!Array.isArray(value)) {
        violations.push(`${path} must be an array`);
        return violations;
      }
      if (prop.minItems !== undefined && value.length < prop.minItems) {
        violations.push(`${path} needs at least ${prop.minItems} item(s)`);
      }
      if (prop.maxItems !== undefined && value.length > prop.maxItems) {
        violations.push(`${path} allows at most ${prop.maxItems} item(s)`);
      }
      // Validate each element against the items schema — production tool
      // schemas declare arrays of line objects (PO/SO/GR/stock-transfer
      // items); without this, malformed or negative quantities inside an
      // array reached the ERP services.
      if (prop.items) {
        value.forEach((element, index) => {
          violations.push(...violationsFor(`${path}[${index}]`, element, prop.items as InputSchemaProp));
        });
      }
      break;
    }
    case 'object': {
      if (!value || typeof value !== 'object' || Array.isArray(value)) {
        violations.push(`${path} must be an object`);
        return violations;
      }
      const nested = prop as InputSchemaProp & {
        properties?: Record<string, InputSchemaProp>;
        required?: string[];
      };
      for (const name of nested.required ?? []) {
        if (!Object.hasOwn(value, name)) violations.push(`${path} is missing required "${name}"`);
      }
      for (const [child, childValue] of Object.entries(value)) {
        const childProp = nested.properties?.[child];
        // The parent path already carries correct quoting — never re-wrap.
        if (childProp) violations.push(...violationsFor(`${path}.${child}`, childValue, childProp));
      }
      break;
    }
    default:
      break;
  }
  if (prop.enum && !prop.enum.includes(value as string)) {
    violations.push(`${path} must be one of: ${prop.enum.join(', ')}`);
  }
  return violations;
}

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
  /**
   * FENCING (PR9.1-1): the inbound turn's fence token. Write tools and draft
   * creation re-verify it at commit time; expired workers cannot create drafts.
   */
  fence?: { messageId: string; token: string };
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
  /** Existing ERP permission string; tool is hidden without it. */
  requiredPermission?: string;
  featureFlag: AgentFeatureFlag;
  /** Phase 3 metadata. */
  version?: number;
  /** Tool drafts a business action that requires explicit user approval. */
  confirmationRequired?: boolean;
  costLevel?: 'low' | 'medium' | 'high';
  /** Execution must leave an AuditLog trail (enforced by the underlying service). */
  auditRequired?: boolean;
  handler: (ctx: AgentToolContext, input: Record<string, unknown>) => Promise<unknown>;
};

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

  register(tool: AgentTool): void {
    if (this.tools.has(tool.name)) {
      throw new Error(`Agent tool "${tool.name}" is already registered`);
    }
    const id = tool.id ?? tool.name;
    if (this.byId.has(id)) {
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

  /** Tools visible to this user under the tenant's feature flags. */
  listFor(user: RequestUser, featureFlags: Record<string, boolean>): AgentTool[] {
    return [...this.tools.values()].filter((tool) => {
      if (featureFlags[tool.featureFlag] === false) return false;
      if (tool.requiredPermission && !user.permissions.includes(tool.requiredPermission)) {
        return false;
      }
      return true;
    });
  }

  toDefs(tools: AgentTool[]): AiToolDef[] {
    return tools.map(({ name, description, inputSchema }) => ({
      name,
      description,
      inputSchema,
    }));
  }

  /**
   * Local JSON-Schema check (#17): model-generated arguments are free-form
   * (they only parse as JSON at the provider wire), so every call is
   * validated against the tool's declared schema before any handler runs —
   * malformed calls fail here, where the model can repair them. Supports the
   * subset of JSON Schema the tools declare: type, enum, required,
   * minLength/maxLength, minimum/maximum. Unknown keywords are ignored and
   * unknown argument keys are left to the handler (they read only known keys).
   */
  validateInput(tool: AgentTool, input: Record<string, unknown>): string[] {
    const violations: string[] = [];
    if (!input || typeof input !== 'object' || Array.isArray(input)) {
      return ['arguments must be a JSON object'];
    }
    const schema = tool.inputSchema as {
      properties?: Record<string, InputSchemaProp>;
      required?: string[];
    };
    for (const name of schema.required ?? []) {
      if (!Object.hasOwn(input, name)) violations.push(`missing required "${name}"`);
    }
    for (const [key, value] of Object.entries(input)) {
      const prop = schema.properties?.[key];
      if (!prop) continue;
      violations.push(...schemaViolations(key, value, prop));
    }
    return violations;
  }
}
