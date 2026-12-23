import { Prisma } from '@prisma/client';
import { OWNER_GRANTED_PERMISSIONS } from '../../../common/auth/permission-catalog';
import { MODULE_KEYS, MODULE_REGISTRY, SIDEBAR_SECTIONS } from '../../../common/config/module-registry';

/**
 * Allowlists for tenant extension manifests (#196). A manifest may only use what
 * is listed here; everything else is refused at validation. Adding to these lists
 * is a code change reviewed like any other: the runtime must already be able to
 * execute what is added, through existing services.
 */

/** Manifest formats this release reads. */
export const SUPPORTED_MANIFEST_SCHEMA_VERSIONS: readonly number[] = [1];
export const CURRENT_MANIFEST_SCHEMA_VERSION = 1;

export const EXTENSION_CAPABILITIES = ['entities', 'fields', 'screens', 'menus', 'permissions', 'actions', 'workflows'] as const;
export type ExtensionCapability = (typeof EXTENSION_CAPABILITIES)[number];

export const SCREEN_TYPES = ['list', 'form', 'detail'] as const;
export type ScreenType = (typeof SCREEN_TYPES)[number];

/**
 * System actions a screen may invoke. Each one is a method on
 * ExtensionRuntimeService; none of them touches stock, ledgers or documents.
 */
export const EXTENSION_ACTIONS = {
  'record.create': { label: 'Create a record of the screen entity', needs: 'write' },
  'record.update': { label: 'Update a record of the screen entity', needs: 'write' },
  'record.delete': { label: 'Delete a record of the screen entity', needs: 'write' },
  'record.transition': { label: 'Move a record through its declared workflow', needs: 'transition' },
  'screen.open': { label: 'Open another screen of the same extension', needs: 'none' },
} as const;
export type ExtensionAction = keyof typeof EXTENSION_ACTIONS;
export const EXTENSION_ACTION_KEYS = Object.keys(EXTENSION_ACTIONS) as ExtensionAction[];

/** Which action needs which capability declared. */
export const ACTION_CAPABILITY: ExtensionCapability = 'actions';

export const MENU_SECTIONS = SIDEBAR_SECTIONS.map((section) => section.id);

/** Icons the web sidebar can draw: the ones the module registry already uses. */
export const MENU_ICONS: readonly string[] = [...new Set(MODULE_KEYS.map((key) => MODULE_REGISTRY[key].sidebarIcon))].sort();

/**
 * System permissions an extension may never depend on: holding them means
 * administering users, billing, API keys or the audit trail, and an extension
 * screen must not become another way in to (or a reason to grant) them.
 */
export const PRIVILEGED_PERMISSIONS: ReadonlySet<string> = new Set(['user:manage', 'billing:manage', 'api:manage', 'audit_log:read', ...OWNER_GRANTED_PERMISSIONS]);

/**
 * Property names that suggest executable content. The schema is strict, so any
 * unknown key is refused anyway; these get a clearer error.
 */
export const EXECUTABLE_KEYS: ReadonlySet<string> = new Set([
  'script',
  'scripts',
  'code',
  'source',
  'javascript',
  'js',
  'python',
  'sql',
  'query',
  'eval',
  'function',
  'handler',
  'hook',
  'hooks',
  'import',
  'imports',
  'require',
  'module',
  'expression',
  'condition',
  'formula',
  'template',
  'webhook',
  'url',
  'endpoint',
  'command',
  'exec',
]);

/** Text that embeds markup or a script URL. Labels are rendered as text, but they are refused outright. */
export const UNSAFE_TEXT = /<\s*\/?\s*[a-z!]|javascript\s*:|data\s*:\s*text\/html|vbscript\s*:/i;

function snake(name: string): string {
  return name.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase();
}

/**
 * Entity keys an extension may not use: every application model, and every
 * module key, so an extension entity can never be mistaken for core data.
 */
export const RESERVED_ENTITY_KEYS: ReadonlySet<string> = new Set([
  ...Object.values(Prisma.ModelName).map(snake),
  ...MODULE_KEYS.map((key) => key.replace(/-/g, '_')),
  'stock',
  'stock_ledger',
  'ledger',
  'journal',
  'inventory',
  'account',
  'accounts',
  'config',
  'user',
  'users',
  'role',
  'roles',
  'permission',
  'permissions',
  'tenant',
  'tenants',
]);

export const MAX = {
  entities: 20,
  fieldsPerEntity: 60,
  screens: 40,
  menus: 20,
  permissions: 40,
  workflows: 20,
  states: 30,
  transitions: 60,
  actionsPerScreen: 10,
  columns: 30,
  manifestBytes: 256 * 1024,
} as const;
