import type { z } from 'zod';
import { isSystemPermission } from '../../../common/auth/permission-catalog';
import { customFieldShapeIssues } from '../../../common/config/custom-fields';
import { MODULE_KEYS, MODULE_REGISTRY, isModuleKey } from '../../../common/config/module-registry';
import {
  EXECUTABLE_KEYS,
  EXTENSION_ACTIONS,
  EXTENSION_CAPABILITIES,
  ExtensionCapability,
  MAX,
  PRIVILEGED_PERMISSIONS,
  RESERVED_ENTITY_KEYS,
  SUPPORTED_MANIFEST_SCHEMA_VERSIONS,
  UNSAFE_TEXT,
} from './extension-catalog';
import { ExtensionManifest, extensionManifestSchema } from './extension-manifest.schema';
import { RegistryKind, RegistryReservation, manifestHash, menuSlot, registryEntries } from './extension-registry';
import { compareSemver, parseSemver } from './semver';

export const MANIFEST_ERROR_CODES = [
  'INVALID_JSON',
  'INVALID_STRUCTURE',
  'REQUIRED_FIELD',
  'UNKNOWN_PROPERTY',
  'EXECUTABLE_CONTENT',
  'UNSUPPORTED_SCHEMA_VERSION',
  'UNSUPPORTED_CAPABILITY',
  'UNDECLARED_CAPABILITY',
  'DUPLICATE_IDENTIFIER',
  'RESERVED_IDENTIFIER',
  'UNKNOWN_REFERENCE',
  'ENTITY_COLLISION',
  'FIELD_COLLISION',
  'SCREEN_COLLISION',
  'MENU_COLLISION',
  'PERMISSION_COLLISION',
  'WORKFLOW_COLLISION',
  'INVALID_PERMISSION',
  'PRIVILEGED_PERMISSION',
  'UNSUPPORTED_ACTION',
  'UNSUPPORTED_WORKFLOW',
  'INVALID_FIELD',
  'UNKNOWN_MODULE',
  'MODULE_DISABLED',
  'CONFIG_SCHEMA_INCOMPATIBLE',
  'APP_VERSION_INCOMPATIBLE',
  'REGISTRY_VERSION_INCOMPATIBLE',
  'ALREADY_INSTALLED',
  'EXTENSION_MISMATCH',
  'VERSION_NOT_NEWER',
  'VERSION_CONTENT_MISMATCH',
  'UNSAFE_UPGRADE',
] as const;
export type ManifestErrorCode = (typeof MANIFEST_ERROR_CODES)[number];

/** One problem: where in the manifest (`entities[0].fields[2].type`), what kind, and why. */
export type ManifestIssue = { code: ManifestErrorCode; path: string; message: string };
export type ManifestWarning = { path: string; message: string };

export type CompatibilityCheckName = 'manifestSchema' | 'appVersion' | 'moduleRegistry' | 'configSchema' | 'capabilities' | 'requiredModules';
export type CompatibilityCheck = {
  check: CompatibilityCheckName;
  status: 'ok' | 'failed' | 'unverified';
  required: string;
  current: string;
};

/** `enable` re-checks an installed version against the tenant and release as they are now. */
export type ExtensionOperationKind = 'install' | 'upgrade' | 'rollback' | 'enable';

/** Module availability for this tenant, from its published config and plan. */
export type ModuleAvailability = Record<string, { enabled: boolean; reason?: string }>;

/** What stored records of the installed version hold, so an upgrade cannot orphan them. */
export type ExtensionDataUsage = Record<string, { records: number; fieldsInUse: string[]; statesInUse: string[] }>;

export type ValidationContext = {
  operation: ExtensionOperationKind;
  release: {
    /** APP_VERSION of the running release, or null when the deployment does not set it. */
    appVersion: string | null;
    /** The config snapshot schema this release writes. */
    configSchemaVersion: number;
    moduleRegistryVersion: number;
  };
  modules: ModuleAvailability;
  /** Slots held by the tenant's other installed extensions. */
  reserved: RegistryReservation[];
  /** The tenant's current installation of this extension id, if any. */
  current?: {
    extensionId: string;
    status: string;
    version: string | null;
    manifest: ExtensionManifest | null;
    /** Stored versions and their hashes: a version number can only ever mean one manifest. */
    storedVersions: { version: string; hash: string }[];
  } | null;
  usage?: ExtensionDataUsage;
};

export type ValidationReport = {
  valid: boolean;
  operation: ExtensionOperationKind;
  extensionId: string | null;
  version: string | null;
  manifestHash: string | null;
  errors: ManifestIssue[];
  warnings: ManifestWarning[];
  compatibility: CompatibilityCheck[];
  summary: { entities: number; fields: number; screens: number; menus: number; permissions: number; workflows: number; requiredModules: string[] } | null;
  /** The parsed manifest, present only when it is valid. */
  manifest?: ExtensionManifest;
};

const COLLISION_CODE: Record<RegistryKind, ManifestErrorCode> = {
  ENTITY: 'ENTITY_COLLISION',
  FIELD: 'FIELD_COLLISION',
  SCREEN: 'SCREEN_COLLISION',
  MENU: 'MENU_COLLISION',
  PERMISSION: 'PERMISSION_COLLISION',
  WORKFLOW: 'WORKFLOW_COLLISION',
};

const RESERVED_FIELD_KEYS = new Set(['id', 'state', 'version', 'created_at', 'updated_at', 'created_by', 'updated_by']);

function formatPath(path: readonly PropertyKey[]): string {
  return path.reduce<string>((out, part) => (typeof part === 'number' ? `${out}[${part}]` : out ? `${out}.${String(part)}` : String(part)), '') || '(root)';
}

function valueAt(raw: unknown, path: readonly PropertyKey[]): unknown {
  let node: unknown = raw;
  for (const part of path) {
    if (node === null || typeof node !== 'object') return undefined;
    node = (node as Record<PropertyKey, unknown>)[part as string];
  }
  return node;
}

/** Keys that suggest code, and text carrying markup or script URLs, anywhere in the document. */
function executableContent(raw: unknown): ManifestIssue[] {
  const issues: ManifestIssue[] = [];
  const walk = (node: unknown, path: PropertyKey[]) => {
    if (typeof node === 'string') {
      // Regular expressions for text fields are data, checked by the field rules.
      if (path[path.length - 1] !== 'pattern' && UNSAFE_TEXT.test(node)) {
        issues.push({ code: 'EXECUTABLE_CONTENT', path: formatPath(path), message: 'Markup and script URLs are not allowed in a manifest' });
      }
      return;
    }
    if (Array.isArray(node)) return node.forEach((item, i) => walk(item, [...path, i]));
    if (node && typeof node === 'object') {
      for (const [key, value] of Object.entries(node as Record<string, unknown>)) {
        if (EXECUTABLE_KEYS.has(key.toLowerCase())) {
          issues.push({
            code: 'EXECUTABLE_CONTENT',
            path: formatPath([...path, key]),
            message: `"${key}" suggests executable content. Extensions are declarative: scripts, code, queries, expressions and remote calls are not supported`,
          });
          continue;
        }
        walk(value, [...path, key]);
      }
    }
  };
  walk(raw, []);
  return issues;
}

function structureIssues(error: z.ZodError, raw: unknown): ManifestIssue[] {
  const issues: ManifestIssue[] = [];
  for (const issue of error.issues) {
    if (issue.code === 'unrecognized_keys') {
      for (const key of issue.keys) {
        if (EXECUTABLE_KEYS.has(key.toLowerCase())) continue; // already reported as executable content
        issues.push({ code: 'UNKNOWN_PROPERTY', path: formatPath([...issue.path, key]), message: `"${key}" is not part of the manifest schema` });
      }
      continue;
    }
    if (issue.code === 'invalid_type' && valueAt(raw, issue.path) === undefined) {
      issues.push({ code: 'REQUIRED_FIELD', path: formatPath(issue.path), message: 'Required' });
      continue;
    }
    issues.push({ code: 'INVALID_STRUCTURE', path: formatPath(issue.path), message: issue.message });
  }
  return issues;
}

/** Indexes of items whose key repeats an earlier item: each repeat is reported once, where it occurs. */
function repeats<T>(items: readonly T[], key: (item: T) => string): Set<number> {
  const seen = new Set<string>();
  const out = new Set<number>();
  items.forEach((item, i) => {
    const k = key(item);
    if (seen.has(k)) out.add(i);
    seen.add(k);
  });
  return out;
}

/**
 * Validates a tenant extension manifest (#196) for an install, upgrade or
 * rollback. Pure: the caller supplies what the tenant has (modules, other
 * extensions, the current installation and its data). Reports every problem.
 */
export function validateManifest(raw: unknown, ctx: ValidationContext): ValidationReport {
  const report: ValidationReport = {
    valid: false,
    operation: ctx.operation,
    extensionId: null,
    version: null,
    manifestHash: null,
    errors: [],
    warnings: [],
    compatibility: [],
    summary: null,
  };
  const errors = report.errors;

  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    errors.push({ code: 'INVALID_JSON', path: '(root)', message: 'A manifest must be a JSON object' });
    return report;
  }
  const doc = raw as Record<string, unknown>;
  if (typeof doc.id === 'string') report.extensionId = doc.id;
  if (typeof doc.version === 'string') report.version = doc.version;
  if (Buffer.byteLength(JSON.stringify(raw), 'utf8') > MAX.manifestBytes) {
    errors.push({ code: 'INVALID_STRUCTURE', path: '(root)', message: `A manifest may be at most ${MAX.manifestBytes / 1024} KB` });
    return report;
  }

  // The schema version decides how to read the rest, so it is checked first.
  const schemaVersion = doc.manifestSchemaVersion;
  const supported = SUPPORTED_MANIFEST_SCHEMA_VERSIONS.join(', ');
  if (typeof schemaVersion !== 'number' || !SUPPORTED_MANIFEST_SCHEMA_VERSIONS.includes(schemaVersion)) {
    report.compatibility.push({ check: 'manifestSchema', status: 'failed', required: String(schemaVersion ?? 'missing'), current: supported });
    errors.push({
      code: schemaVersion === undefined ? 'REQUIRED_FIELD' : 'UNSUPPORTED_SCHEMA_VERSION',
      path: 'manifestSchemaVersion',
      message: `This release reads manifest schema version ${supported}; the manifest declares ${String(schemaVersion ?? 'none')}. Ask the publisher for a manifest in a supported version.`,
    });
    errors.push(...executableContent(raw));
    return report;
  }
  report.compatibility.push({ check: 'manifestSchema', status: 'ok', required: String(schemaVersion), current: supported });

  errors.push(...executableContent(raw));
  const parsed = extensionManifestSchema.safeParse(raw);
  if (!parsed.success) {
    errors.push(...structureIssues(parsed.error, raw));
    return report;
  }
  const manifest = parsed.data;
  report.extensionId = manifest.id;
  report.version = manifest.version;
  report.manifestHash = manifestHash(manifest);

  checkCapabilities(manifest, report);
  checkPermissions(manifest, errors);
  checkEntities(manifest, errors);
  checkWorkflows(manifest, report);
  checkScreens(manifest, errors);
  checkMenus(manifest, errors);
  checkModules(manifest, ctx, report);
  checkCompatibility(manifest, ctx, report);
  checkCollisions(manifest, ctx, errors);
  checkLifecycle(manifest, ctx, report);

  const entities = manifest.entities ?? [];
  report.summary = {
    entities: entities.length,
    fields: entities.reduce((n, e) => n + e.fields.length, 0),
    screens: manifest.screens?.length ?? 0,
    menus: manifest.menus?.length ?? 0,
    permissions: manifest.permissions?.length ?? 0,
    workflows: manifest.workflows?.length ?? 0,
    requiredModules: manifest.requiredModules,
  };
  report.valid = errors.length === 0;
  if (report.valid) report.manifest = manifest;
  return report;
}

function checkCapabilities(manifest: ExtensionManifest, report: ValidationReport) {
  const declared = new Set<string>();
  const failed: string[] = [];
  manifest.capabilities.forEach((capability, i) => {
    if (declared.has(capability)) {
      report.errors.push({ code: 'DUPLICATE_IDENTIFIER', path: `capabilities[${i}]`, message: `"${capability}" is declared twice` });
    }
    declared.add(capability);
    if (!(EXTENSION_CAPABILITIES as readonly string[]).includes(capability)) {
      failed.push(capability);
      report.errors.push({
        code: 'UNSUPPORTED_CAPABILITY',
        path: `capabilities[${i}]`,
        message: `"${capability}" is not a supported capability. Supported: ${EXTENSION_CAPABILITIES.join(', ')}`,
      });
    }
  });
  const used: [ExtensionCapability, string, boolean][] = [
    ['entities', 'entities', (manifest.entities?.length ?? 0) > 0],
    ['fields', 'entities', (manifest.entities?.length ?? 0) > 0],
    ['screens', 'screens', (manifest.screens?.length ?? 0) > 0],
    ['menus', 'menus', (manifest.menus?.length ?? 0) > 0],
    ['permissions', 'permissions', (manifest.permissions?.length ?? 0) > 0],
    ['workflows', 'workflows', (manifest.workflows?.length ?? 0) > 0],
    ['actions', 'screens', (manifest.screens ?? []).some((s) => (s.actions?.length ?? 0) > 0)],
  ];
  for (const [capability, path, inUse] of used) {
    if (inUse && !declared.has(capability)) {
      failed.push(capability);
      report.errors.push({ code: 'UNDECLARED_CAPABILITY', path, message: `Uses ${capability} without declaring the "${capability}" capability` });
    }
  }
  report.compatibility.push({
    check: 'capabilities',
    status: failed.length ? 'failed' : 'ok',
    required: [...declared].join(', '),
    current: EXTENSION_CAPABILITIES.join(', '),
  });
}

function checkPermissions(manifest: ExtensionManifest, errors: ManifestIssue[]) {
  const permissions = manifest.permissions ?? [];
  const dup = repeats(permissions, (p) => p.key);
  permissions.forEach((permission, i) => {
    if (dup.has(i)) errors.push({ code: 'DUPLICATE_IDENTIFIER', path: `permissions[${i}].key`, message: `Permission "${permission.key}" is declared more than once` });
    permission.grantedBy.forEach((system, j) => {
      const path = `permissions[${i}].grantedBy[${j}]`;
      if (system === '*' || system.includes('*')) {
        errors.push({ code: 'PRIVILEGED_PERMISSION', path, message: 'Wildcards are not allowed: an extension permission must name the system permissions it requires' });
      } else if (!isSystemPermission(system)) {
        errors.push({ code: 'INVALID_PERMISSION', path, message: `"${system}" is not a system permission. Extension permissions can only be granted by existing role permissions` });
      } else if (PRIVILEGED_PERMISSIONS.has(system)) {
        errors.push({ code: 'PRIVILEGED_PERMISSION', path, message: `"${system}" is an administrative permission; extensions cannot depend on it` });
      }
    });
    if (new Set(permission.grantedBy).size !== permission.grantedBy.length) {
      errors.push({ code: 'DUPLICATE_IDENTIFIER', path: `permissions[${i}].grantedBy`, message: 'A system permission is listed twice' });
    }
  });
}

function permissionRef(manifest: ExtensionManifest, key: string | undefined, path: string, errors: ManifestIssue[]) {
  if (key === undefined) return;
  if (!(manifest.permissions ?? []).some((p) => p.key === key)) {
    errors.push({ code: 'UNKNOWN_REFERENCE', path, message: `Permission "${key}" is not declared in permissions` });
  }
}

function checkEntities(manifest: ExtensionManifest, errors: ManifestIssue[]) {
  const entities = manifest.entities ?? [];
  const dup = repeats(entities, (e) => e.key);
  entities.forEach((entity, i) => {
    const base = `entities[${i}]`;
    if (dup.has(i)) errors.push({ code: 'DUPLICATE_IDENTIFIER', path: `${base}.key`, message: `Entity "${entity.key}" is declared more than once` });
    if (RESERVED_ENTITY_KEYS.has(entity.key)) {
      errors.push({ code: 'RESERVED_IDENTIFIER', path: `${base}.key`, message: `"${entity.key}" names application data; choose a key specific to the extension` });
    }
    permissionRef(manifest, entity.readPermission, `${base}.readPermission`, errors);
    permissionRef(manifest, entity.writePermission, `${base}.writePermission`, errors);

    const fieldDup = repeats(entity.fields, (f) => f.key);
    entity.fields.forEach((field, j) => {
      const path = `${base}.fields[${j}]`;
      if (fieldDup.has(j)) errors.push({ code: 'FIELD_COLLISION', path: `${path}.key`, message: `Field "${field.key}" is declared more than once in ${entity.key}` });
      if (RESERVED_FIELD_KEYS.has(field.key)) errors.push({ code: 'RESERVED_IDENTIFIER', path: `${path}.key`, message: `"${field.key}" is a record property and cannot be a field` });
      for (const issue of customFieldShapeIssues({ fieldKey: field.key, fieldType: field.type, options: field.options, validation: field.validation, defaultValue: field.defaultValue })) {
        errors.push({ code: 'INVALID_FIELD', path: `${path}.${issue.path}`, message: issue.message });
      }
    });
    if (!entity.fields.some((f) => f.key === entity.titleField)) {
      errors.push({ code: 'UNKNOWN_REFERENCE', path: `${base}.titleField`, message: `"${entity.titleField}" is not a field of ${entity.key}` });
    }
    if (entity.workflow !== undefined) {
      const workflow = (manifest.workflows ?? []).find((w) => w.key === entity.workflow);
      if (!workflow) errors.push({ code: 'UNKNOWN_REFERENCE', path: `${base}.workflow`, message: `Workflow "${entity.workflow}" is not declared` });
      else if (workflow.entity !== entity.key) {
        errors.push({ code: 'UNSUPPORTED_WORKFLOW', path: `${base}.workflow`, message: `Workflow "${workflow.key}" belongs to ${workflow.entity}, not ${entity.key}` });
      }
    }
  });
}

function checkWorkflows(manifest: ExtensionManifest, report: ValidationReport) {
  const errors = report.errors;
  const workflows = manifest.workflows ?? [];
  const dup = repeats(workflows, (w) => w.key);
  const perEntity = repeats(workflows, (w) => w.entity);
  workflows.forEach((workflow, i) => {
    const base = `workflows[${i}]`;
    if (dup.has(i)) errors.push({ code: 'DUPLICATE_IDENTIFIER', path: `${base}.key`, message: `Workflow "${workflow.key}" is declared more than once` });
    if (perEntity.has(i)) errors.push({ code: 'UNSUPPORTED_WORKFLOW', path: `${base}.entity`, message: `An entity can have one workflow; ${workflow.entity} has several` });
    const entity = (manifest.entities ?? []).find((e) => e.key === workflow.entity);
    if (!entity) errors.push({ code: 'UNKNOWN_REFERENCE', path: `${base}.entity`, message: `Entity "${workflow.entity}" is not declared` });
    else if (entity.workflow !== workflow.key) {
      errors.push({ code: 'UNSUPPORTED_WORKFLOW', path: `${base}.entity`, message: `${workflow.entity} does not name this workflow in its "workflow" property` });
    }

    const states = new Map(workflow.states.map((s) => [s.key, s]));
    const stateDup = repeats(workflow.states, (s) => s.key);
    workflow.states.forEach((state, j) => {
      if (stateDup.has(j)) errors.push({ code: 'DUPLICATE_IDENTIFIER', path: `${base}.states[${j}].key`, message: `State "${state.key}" is declared more than once` });
    });
    if (!states.has(workflow.initialState)) {
      errors.push({ code: 'UNKNOWN_REFERENCE', path: `${base}.initialState`, message: `"${workflow.initialState}" is not one of the states` });
    } else if (states.get(workflow.initialState)?.terminal) {
      errors.push({ code: 'UNSUPPORTED_WORKFLOW', path: `${base}.initialState`, message: 'The initial state cannot be terminal' });
    }

    const transitionDup = repeats(workflow.transitions, (t) => t.key);
    const reachable = new Set([workflow.initialState]);
    workflow.transitions.forEach((transition, j) => {
      const path = `${base}.transitions[${j}]`;
      if (transitionDup.has(j)) errors.push({ code: 'DUPLICATE_IDENTIFIER', path: `${path}.key`, message: `Transition "${transition.key}" is declared more than once` });
      transition.from.forEach((from, k) => {
        if (!states.has(from)) errors.push({ code: 'UNKNOWN_REFERENCE', path: `${path}.from[${k}]`, message: `"${from}" is not one of the states` });
        else if (states.get(from)?.terminal) errors.push({ code: 'UNSUPPORTED_WORKFLOW', path: `${path}.from[${k}]`, message: `"${from}" is terminal; nothing can leave it` });
      });
      if (!states.has(transition.to)) errors.push({ code: 'UNKNOWN_REFERENCE', path: `${path}.to`, message: `"${transition.to}" is not one of the states` });
      if (transition.from.includes(transition.to)) {
        errors.push({ code: 'UNSUPPORTED_WORKFLOW', path: `${path}.to`, message: 'A transition must move to a different state' });
      }
      permissionRef(manifest, transition.permission, `${path}.permission`, errors);
    });
    // Reachability, for a warning: states nothing can reach are probably a mistake.
    let grew = true;
    while (grew) {
      grew = false;
      for (const t of workflow.transitions) {
        if (!reachable.has(t.to) && t.from.some((f) => reachable.has(f))) {
          reachable.add(t.to);
          grew = true;
        }
      }
    }
    for (const state of workflow.states) {
      if (!reachable.has(state.key)) report.warnings.push({ path: `${base}.states`, message: `State "${state.key}" cannot be reached from ${workflow.initialState}` });
    }
  });
}

function checkScreens(manifest: ExtensionManifest, errors: ManifestIssue[]) {
  const screens = manifest.screens ?? [];
  const dup = repeats(screens, (s) => s.key);
  screens.forEach((screen, i) => {
    const base = `screens[${i}]`;
    if (dup.has(i)) errors.push({ code: 'SCREEN_COLLISION', path: `${base}.key`, message: `Screen "${screen.key}" is declared more than once` });
    const entity = (manifest.entities ?? []).find((e) => e.key === screen.entity);
    if (!entity) {
      errors.push({ code: 'UNKNOWN_REFERENCE', path: `${base}.entity`, message: `Entity "${screen.entity}" is not declared` });
      return;
    }
    const fieldKeys = new Set(entity.fields.map((f) => f.key));
    const list = screen.type === 'list';
    const own = list ? 'columns' : 'fields';
    const other = list ? 'fields' : 'columns';
    if (!screen[own]) errors.push({ code: 'REQUIRED_FIELD', path: `${base}.${own}`, message: `A ${screen.type} screen lists its ${own}` });
    if (screen[other]) errors.push({ code: 'INVALID_STRUCTURE', path: `${base}.${other}`, message: `A ${screen.type} screen has ${own}, not ${other}` });
    (screen[own] ?? []).forEach((key, j) => {
      if (!fieldKeys.has(key)) errors.push({ code: 'UNKNOWN_REFERENCE', path: `${base}.${own}[${j}]`, message: `"${key}" is not a field of ${entity.key}` });
    });
    if (new Set(screen[own] ?? []).size !== (screen[own] ?? []).length) {
      errors.push({ code: 'FIELD_COLLISION', path: `${base}.${own}`, message: 'A field is listed twice' });
    }

    const actionDup = repeats(screen.actions ?? [], (a) => a.key);
    (screen.actions ?? []).forEach((action, j) => {
      const path = `${base}.actions[${j}]`;
      if (actionDup.has(j)) errors.push({ code: 'DUPLICATE_IDENTIFIER', path: `${path}.key`, message: `Action "${action.key}" is declared more than once` });
      if (!Object.hasOwn(EXTENSION_ACTIONS, action.action)) {
        errors.push({
          code: 'UNSUPPORTED_ACTION',
          path: `${path}.action`,
          message: `"${action.action}" is not a registered system action. Supported: ${Object.keys(EXTENSION_ACTIONS).join(', ')}`,
        });
        return;
      }
      const placement: Record<string, readonly string[]> = {
        'record.create': ['form'],
        'record.update': ['form'],
        'record.delete': ['detail'],
        'record.transition': ['detail'],
        'screen.open': ['list', 'form', 'detail'],
      };
      if (!placement[action.action].includes(screen.type)) {
        errors.push({ code: 'UNSUPPORTED_ACTION', path: `${path}.action`, message: `${action.action} is available on ${placement[action.action].join(' and ')} screens only` });
      }
      if (action.action === 'screen.open') {
        const target = screens.find((s) => s.key === action.target);
        if (!action.target) errors.push({ code: 'REQUIRED_FIELD', path: `${path}.target`, message: 'screen.open needs a target screen' });
        else if (!target) errors.push({ code: 'UNKNOWN_REFERENCE', path: `${path}.target`, message: `Screen "${action.target}" is not declared` });
        else if (target.key === screen.key) errors.push({ code: 'UNSUPPORTED_ACTION', path: `${path}.target`, message: 'A screen cannot open itself' });
        else if (target.entity !== screen.entity) errors.push({ code: 'UNSUPPORTED_ACTION', path: `${path}.target`, message: 'screen.open can only open a screen of the same entity' });
      } else if (action.target !== undefined) {
        errors.push({ code: 'INVALID_STRUCTURE', path: `${path}.target`, message: 'Only screen.open has a target' });
      }
      if (action.action === 'record.transition') {
        const workflow = (manifest.workflows ?? []).find((w) => w.key === entity.workflow);
        if (!action.transition) errors.push({ code: 'REQUIRED_FIELD', path: `${path}.transition`, message: 'record.transition names the transition it runs' });
        else if (!workflow) errors.push({ code: 'UNSUPPORTED_WORKFLOW', path: `${path}.transition`, message: `${entity.key} has no workflow` });
        else if (!workflow.transitions.some((t) => t.key === action.transition)) {
          errors.push({ code: 'UNKNOWN_REFERENCE', path: `${path}.transition`, message: `"${action.transition}" is not a transition of ${workflow.key}` });
        }
      } else if (action.transition !== undefined) {
        errors.push({ code: 'INVALID_STRUCTURE', path: `${path}.transition`, message: 'Only record.transition names a transition' });
      }
    });
  });
}

function checkMenus(manifest: ExtensionManifest, errors: ManifestIssue[]) {
  const menus = manifest.menus ?? [];
  const keyDup = repeats(menus, (m) => m.key);
  const slotDup = repeats(menus, (m) => menuSlot(m.section, m.label));
  menus.forEach((menu, i) => {
    const base = `menus[${i}]`;
    if (keyDup.has(i)) errors.push({ code: 'DUPLICATE_IDENTIFIER', path: `${base}.key`, message: `Menu "${menu.key}" is declared more than once` });
    if (slotDup.has(i)) {
      errors.push({ code: 'MENU_COLLISION', path: `${base}.label`, message: `Two menu entries are labelled "${menu.label}" in ${menu.section}` });
    }
    const core = MODULE_KEYS.find((key) => MODULE_REGISTRY[key].sidebarSection === menu.section && MODULE_REGISTRY[key].label.toLowerCase() === menu.label.trim().toLowerCase());
    if (core) errors.push({ code: 'MENU_COLLISION', path: `${base}.label`, message: `"${menu.label}" is already a menu entry of the ${MODULE_REGISTRY[core].label} module in this section` });
    if (!(manifest.screens ?? []).some((s) => s.key === menu.screen)) {
      errors.push({ code: 'UNKNOWN_REFERENCE', path: `${base}.screen`, message: `Screen "${menu.screen}" is not declared` });
    }
    permissionRef(manifest, menu.permission, `${base}.permission`, errors);
  });
}

function checkModules(manifest: ExtensionManifest, ctx: ValidationContext, report: ValidationReport) {
  const failed: string[] = [];
  const dup = repeats(manifest.requiredModules, (m) => m);
  manifest.requiredModules.forEach((key, i) => {
    const path = `requiredModules[${i}]`;
    if (dup.has(i)) report.errors.push({ code: 'DUPLICATE_IDENTIFIER', path, message: `"${key}" is listed twice` });
    if (!isModuleKey(key)) {
      failed.push(key);
      report.errors.push({ code: 'UNKNOWN_MODULE', path, message: `"${key}" is not a module of this application` });
      return;
    }
    const availability = ctx.modules[key];
    if (!availability?.enabled) {
      failed.push(key);
      report.errors.push({
        code: 'MODULE_DISABLED',
        path,
        message: `${MODULE_REGISTRY[key].label} is not available to this company${availability?.reason ? ` (${availability.reason})` : ''}. Enable it in the published configuration first`,
      });
    }
  });
  report.compatibility.push({
    check: 'requiredModules',
    status: failed.length ? 'failed' : 'ok',
    required: manifest.requiredModules.join(', ') || 'none',
    current: failed.length ? `unavailable: ${failed.join(', ')}` : 'all available',
  });
}

function checkCompatibility(manifest: ExtensionManifest, ctx: ValidationContext, report: ValidationReport) {
  const { minAppVersion, configSchemaVersions, moduleRegistryVersion } = manifest.compatibility;

  const current = parseSemver(ctx.release.appVersion);
  if (!current) {
    report.compatibility.push({ check: 'appVersion', status: 'unverified', required: `>= ${minAppVersion}`, current: ctx.release.appVersion ?? 'not set' });
    report.warnings.push({
      path: 'compatibility.minAppVersion',
      message: 'This deployment does not report a release version (APP_VERSION), so the minimum application version cannot be checked',
    });
  } else {
    const ok = compareSemver(current, parseSemver(minAppVersion)!) >= 0;
    report.compatibility.push({ check: 'appVersion', status: ok ? 'ok' : 'failed', required: `>= ${minAppVersion}`, current: ctx.release.appVersion! });
    if (!ok) {
      report.errors.push({
        code: 'APP_VERSION_INCOMPATIBLE',
        path: 'compatibility.minAppVersion',
        message: `Requires application ${minAppVersion} or later; this deployment runs ${ctx.release.appVersion}. Upgrade the application or use an earlier extension version`,
      });
    }
  }

  const configOk = configSchemaVersions.includes(ctx.release.configSchemaVersion);
  report.compatibility.push({ check: 'configSchema', status: configOk ? 'ok' : 'failed', required: configSchemaVersions.join(', '), current: String(ctx.release.configSchemaVersion) });
  if (!configOk) {
    report.errors.push({
      code: 'CONFIG_SCHEMA_INCOMPATIBLE',
      path: 'compatibility.configSchemaVersions',
      message: `Supports configuration schema ${configSchemaVersions.join(', ')}; this release uses ${ctx.release.configSchemaVersion}. The definitions are not migrated automatically: ask the publisher for a compatible version`,
    });
  }

  const registryOk = moduleRegistryVersion === ctx.release.moduleRegistryVersion;
  report.compatibility.push({ check: 'moduleRegistry', status: registryOk ? 'ok' : 'failed', required: String(moduleRegistryVersion), current: String(ctx.release.moduleRegistryVersion) });
  if (!registryOk) {
    report.errors.push({
      code: 'REGISTRY_VERSION_INCOMPATIBLE',
      path: 'compatibility.moduleRegistryVersion',
      message: `Written for module registry version ${moduleRegistryVersion}; this release has version ${ctx.release.moduleRegistryVersion}, whose module keys may differ`,
    });
  }
}

function checkCollisions(manifest: ExtensionManifest, ctx: ValidationContext, errors: ManifestIssue[]) {
  const held = new Map(ctx.reserved.filter((r) => r.extensionId !== manifest.id).map((r) => [`${r.kind}|${r.key}`, r.extensionId]));
  const labels: Record<RegistryKind, string> = { ENTITY: 'Entity', FIELD: 'Field', SCREEN: 'Screen', MENU: 'Menu entry', PERMISSION: 'Permission', WORKFLOW: 'Workflow' };
  for (const entry of registryEntries(manifest)) {
    const owner = held.get(`${entry.kind}|${entry.key}`);
    if (!owner) continue;
    errors.push({
      code: COLLISION_CODE[entry.kind],
      path: pathOfEntry(manifest, entry.kind, entry.key),
      message: `${labels[entry.kind]} "${entry.key}" is already registered by the extension "${owner}" in this company`,
    });
  }
}

function pathOfEntry(manifest: ExtensionManifest, kind: RegistryKind, key: string): string {
  switch (kind) {
    case 'ENTITY':
      return `entities[${(manifest.entities ?? []).findIndex((e) => e.key === key)}].key`;
    case 'FIELD': {
      const [entityKey, fieldKey] = key.split('.');
      const i = (manifest.entities ?? []).findIndex((e) => e.key === entityKey);
      return `entities[${i}].fields[${manifest.entities![i].fields.findIndex((f) => f.key === fieldKey)}].key`;
    }
    case 'SCREEN':
      return `screens[${(manifest.screens ?? []).findIndex((s) => `${manifest.id}/${s.key}` === key)}].key`;
    case 'MENU':
      return `menus[${(manifest.menus ?? []).findIndex((m) => menuSlot(m.section, m.label) === key)}].label`;
    case 'PERMISSION':
      return `permissions[${(manifest.permissions ?? []).findIndex((p) => p.key === key)}].key`;
    case 'WORKFLOW':
      return `workflows[${(manifest.workflows ?? []).findIndex((w) => w.key === key)}].key`;
  }
}

function checkLifecycle(manifest: ExtensionManifest, ctx: ValidationContext, report: ValidationReport) {
  const errors = report.errors;
  const current = ctx.current && ctx.current.status !== 'UNINSTALLED' ? ctx.current : null;

  if (ctx.operation === 'install' && current) {
    errors.push({
      code: 'ALREADY_INSTALLED',
      path: 'id',
      message: `"${manifest.id}" is already installed (version ${current.version}, ${current.status.toLowerCase()}). Upgrade it instead`,
    });
  }
  if ((ctx.operation === 'upgrade' || ctx.operation === 'rollback') && current) {
    if (manifest.id !== current.extensionId) {
      errors.push({ code: 'EXTENSION_MISMATCH', path: 'id', message: `This manifest is "${manifest.id}", not "${current.extensionId}"` });
    } else if (ctx.operation === 'upgrade' && current.version && compareSemver(parseSemver(manifest.version)!, parseSemver(current.version)!) <= 0) {
      errors.push({ code: 'VERSION_NOT_NEWER', path: 'version', message: `Version ${manifest.version} is not newer than the installed ${current.version}` });
    }
  }
  const stored = ctx.current?.storedVersions.find((v) => v.version === manifest.version);
  if (stored && report.manifestHash && stored.hash !== report.manifestHash) {
    errors.push({
      code: 'VERSION_CONTENT_MISMATCH',
      path: 'version',
      message: `Version ${manifest.version} was installed before with different content. Publish changes under a new version number`,
    });
  }

  if ((ctx.operation === 'upgrade' || ctx.operation === 'rollback') && current?.manifest && ctx.usage) {
    errors.push(...upgradeSafetyIssues(current.manifest, manifest, ctx.usage));
  }
}

/**
 * Changes an upgrade (or rollback) may not make while records depend on them:
 * removing an entity, a field that holds values or its type, or a state records are in.
 */
export function upgradeSafetyIssues(from: ExtensionManifest, to: ExtensionManifest, usage: ExtensionDataUsage): ManifestIssue[] {
  const issues: ManifestIssue[] = [];
  for (const before of from.entities ?? []) {
    const used = usage[before.key];
    if (!used || used.records === 0) continue;
    const i = (to.entities ?? []).findIndex((e) => e.key === before.key);
    if (i < 0) {
      issues.push({ code: 'UNSAFE_UPGRADE', path: 'entities', message: `Removes entity "${before.key}", which holds ${used.records} record(s). Delete them first or keep the entity` });
      continue;
    }
    const after = to.entities![i];
    for (const fieldKey of used.fieldsInUse) {
      const old = before.fields.find((f) => f.key === fieldKey);
      const j = after.fields.findIndex((f) => f.key === fieldKey);
      if (j < 0) {
        issues.push({ code: 'UNSAFE_UPGRADE', path: `entities[${i}].fields`, message: `Removes field "${before.key}.${fieldKey}", which records hold values for` });
      } else if (old && old.type !== after.fields[j].type) {
        issues.push({ code: 'UNSAFE_UPGRADE', path: `entities[${i}].fields[${j}].type`, message: `Changes "${before.key}.${fieldKey}" from ${old.type} to ${after.fields[j].type} while records hold values for it` });
      }
    }
    if (used.statesInUse.length) {
      const workflow = (to.workflows ?? []).find((w) => w.key === after.workflow);
      const states = new Set(workflow?.states.map((s) => s.key) ?? []);
      const lost = used.statesInUse.filter((s) => !states.has(s));
      if (lost.length) {
        issues.push({ code: 'UNSAFE_UPGRADE', path: `entities[${i}].workflow`, message: `Records of "${before.key}" are in state ${lost.join(', ')}, which this version no longer has` });
      }
    }
  }
  return issues;
}
