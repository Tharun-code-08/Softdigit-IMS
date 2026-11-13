import { z } from 'zod';
import { CUSTOM_FIELD_TYPES } from '../../../common/config/custom-fields';
import { EXTENSION_ACTION_KEYS, EXTENSION_CAPABILITIES, MAX, MENU_ICONS, MENU_SECTIONS, SCREEN_TYPES } from './extension-catalog';

/**
 * Tenant extension manifest, schema version 1 (#196). Every object is strict:
 * an unknown key is an error, never silently stored.
 */

export const EXTENSION_ID = /^[a-z][a-z0-9-]{2,39}$/;
export const SEMVER = /^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/;
/** Entity, field and workflow keys: the custom-field key format. */
export const SNAKE_KEY = /^[a-z][a-z0-9_]{1,39}$/;
/** Screen, menu and action keys. */
export const KEBAB_KEY = /^[a-z][a-z0-9-]{1,39}$/;
/** Extension permission keys: `area.verb`, distinct from system `resource:action` names. */
export const EXTENSION_PERMISSION_KEY = /^[a-z][a-z0-9_]{1,30}\.[a-z][a-z0-9_]{1,30}$/;
export const STATE_KEY = /^[A-Z][A-Z0-9_]{1,39}$/;

const label = z.string().trim().min(1).max(80);
const longText = z.string().trim().max(1000);

const fieldOption = z.strictObject({
  value: z.string().trim().min(1).max(100),
  label: z.string().trim().min(1).max(200),
});

const fieldValidation = z.strictObject({
  min: z.number().finite().optional(),
  max: z.number().finite().optional(),
  maxLength: z.number().int().positive().max(10_000).optional(),
  pattern: z.string().min(1).max(200).optional(),
});

export const extensionFieldSchema = z.strictObject({
  key: z.string().regex(SNAKE_KEY, 'Must start with a letter and use lowercase letters, digits and _ (2-40 characters)'),
  label,
  type: z.enum(CUSTOM_FIELD_TYPES),
  options: z.array(fieldOption).min(1).max(200).optional(),
  validation: fieldValidation.optional(),
  required: z.boolean().optional(),
  defaultValue: z.union([z.string().max(10_000), z.number().finite(), z.boolean(), z.array(z.string().max(100)).max(200)]).optional(),
  helpText: z.string().trim().max(300).optional(),
});

export const extensionEntitySchema = z.strictObject({
  key: z.string().regex(SNAKE_KEY, 'Must start with a letter and use lowercase letters, digits and _ (2-40 characters)'),
  label,
  pluralLabel: label,
  description: longText.optional(),
  titleField: z.string().regex(SNAKE_KEY),
  readPermission: z.string().regex(EXTENSION_PERMISSION_KEY),
  writePermission: z.string().regex(EXTENSION_PERMISSION_KEY),
  workflow: z.string().regex(SNAKE_KEY).optional(),
  fields: z.array(extensionFieldSchema).min(1).max(MAX.fieldsPerEntity),
});

export const screenActionSchema = z.strictObject({
  key: z.string().regex(KEBAB_KEY),
  label,
  action: z.string().min(1).max(60),
  /** screen.open: the screen to open. */
  target: z.string().regex(KEBAB_KEY).optional(),
  /** record.transition: the workflow transition to run. */
  transition: z.string().regex(SNAKE_KEY).optional(),
});

export const extensionScreenSchema = z.strictObject({
  key: z.string().regex(KEBAB_KEY, 'Must start with a letter and use lowercase letters, digits and - (2-40 characters)'),
  type: z.enum(SCREEN_TYPES),
  title: label,
  description: longText.optional(),
  entity: z.string().regex(SNAKE_KEY),
  /** list: the columns shown, in order. */
  columns: z.array(z.string().regex(SNAKE_KEY)).min(1).max(MAX.columns).optional(),
  /** form / detail: the fields shown, in order. */
  fields: z.array(z.string().regex(SNAKE_KEY)).min(1).max(MAX.fieldsPerEntity).optional(),
  actions: z.array(screenActionSchema).max(MAX.actionsPerScreen).optional(),
});

export const extensionMenuSchema = z.strictObject({
  key: z.string().regex(KEBAB_KEY),
  label: z.string().trim().min(1).max(40),
  section: z.enum(MENU_SECTIONS as [string, ...string[]]),
  icon: z.enum(MENU_ICONS as [string, ...string[]]),
  screen: z.string().regex(KEBAB_KEY),
  /** Defaults to the read permission of the screen's entity. */
  permission: z.string().regex(EXTENSION_PERMISSION_KEY).optional(),
});

export const extensionPermissionSchema = z.strictObject({
  key: z.string().regex(EXTENSION_PERMISSION_KEY, 'Must look like area.verb (lowercase letters, digits and _)'),
  label,
  description: longText.optional(),
  /** Held only by users who already hold every one of these system permissions. */
  grantedBy: z.array(z.string().min(1).max(60)).min(1).max(5),
});

export const workflowStateSchema = z.strictObject({
  key: z.string().regex(STATE_KEY, 'States are UPPER_SNAKE_CASE'),
  label,
  terminal: z.boolean().optional(),
});

export const workflowTransitionSchema = z.strictObject({
  key: z.string().regex(SNAKE_KEY),
  label,
  from: z.array(z.string().regex(STATE_KEY)).min(1).max(MAX.states),
  to: z.string().regex(STATE_KEY),
  permission: z.string().regex(EXTENSION_PERMISSION_KEY).optional(),
});

export const extensionWorkflowSchema = z.strictObject({
  key: z.string().regex(SNAKE_KEY),
  label,
  entity: z.string().regex(SNAKE_KEY),
  initialState: z.string().regex(STATE_KEY),
  states: z.array(workflowStateSchema).min(2).max(MAX.states),
  transitions: z.array(workflowTransitionSchema).min(1).max(MAX.transitions),
});

export const extensionManifestSchema = z.strictObject({
  manifestSchemaVersion: z.number().int().positive(),
  id: z.string().regex(EXTENSION_ID, 'Must start with a letter and use lowercase letters, digits and - (3-40 characters)'),
  name: label,
  description: longText,
  version: z.string().regex(SEMVER, 'Must be a version like 1.2.3'),
  publisher: z.strictObject({
    name: label,
    contact: z.email().max(200).optional(),
  }),
  compatibility: z.strictObject({
    minAppVersion: z.string().regex(SEMVER, 'Must be a version like 1.2.3'),
    configSchemaVersions: z.array(z.number().int().positive()).min(1).max(20),
    moduleRegistryVersion: z.number().int().positive(),
  }),
  requiredModules: z.array(z.string().min(1).max(60)).max(30),
  capabilities: z.array(z.string().min(1).max(40)).min(1).max(EXTENSION_CAPABILITIES.length + 5),
  permissions: z.array(extensionPermissionSchema).max(MAX.permissions).optional(),
  entities: z.array(extensionEntitySchema).max(MAX.entities).optional(),
  screens: z.array(extensionScreenSchema).max(MAX.screens).optional(),
  menus: z.array(extensionMenuSchema).max(MAX.menus).optional(),
  workflows: z.array(extensionWorkflowSchema).max(MAX.workflows).optional(),
});

export type ExtensionManifest = z.infer<typeof extensionManifestSchema>;
export type ExtensionEntity = z.infer<typeof extensionEntitySchema>;
export type ExtensionField = z.infer<typeof extensionFieldSchema>;
export type ExtensionScreen = z.infer<typeof extensionScreenSchema>;
export type ExtensionMenu = z.infer<typeof extensionMenuSchema>;
export type ExtensionPermission = z.infer<typeof extensionPermissionSchema>;
export type ExtensionWorkflow = z.infer<typeof extensionWorkflowSchema>;
export type ExtensionScreenAction = z.infer<typeof screenActionSchema>;

export { EXTENSION_ACTION_KEYS };
