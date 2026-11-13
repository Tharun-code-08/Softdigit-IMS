import { createHash } from 'crypto';
import type { ExtensionManifest } from './extension-manifest.schema';

/**
 * What an installed extension reserves in its tenant (#196). Rows are unique per
 * (company, kind, key) in `extension_registry_entries`, so two extensions of one
 * tenant can never hold the same entity, field, screen route, menu slot,
 * permission or workflow, even when installed concurrently.
 */
export const REGISTRY_KINDS = ['ENTITY', 'FIELD', 'SCREEN', 'MENU', 'PERMISSION', 'WORKFLOW'] as const;
export type RegistryKind = (typeof REGISTRY_KINDS)[number];

export type RegistryEntryDraft = { kind: RegistryKind; key: string; definition: Record<string, unknown> };

/** A slot held by an installed extension: what the validator checks collisions against. */
export type RegistryReservation = { kind: RegistryKind; key: string; extensionId: string };

/** The visible sidebar slot of a menu entry: its section and its label, case-insensitive. */
export function menuSlot(section: string, label: string): string {
  return `${section}:${label.trim().toLowerCase().replace(/\s+/g, ' ')}`;
}

export function screenRoute(extensionId: string, screenKey: string): string {
  return `${extensionId}/${screenKey}`;
}

export function registryEntries(manifest: ExtensionManifest): RegistryEntryDraft[] {
  const entries: RegistryEntryDraft[] = [];
  for (const entity of manifest.entities ?? []) {
    const { fields, ...rest } = entity;
    entries.push({ kind: 'ENTITY', key: entity.key, definition: { ...rest, fieldKeys: fields.map((f) => f.key) } });
    for (const field of fields) entries.push({ kind: 'FIELD', key: `${entity.key}.${field.key}`, definition: { entity: entity.key, ...field } });
  }
  for (const screen of manifest.screens ?? []) {
    entries.push({ kind: 'SCREEN', key: screenRoute(manifest.id, screen.key), definition: { ...screen } });
  }
  for (const menu of manifest.menus ?? []) {
    entries.push({ kind: 'MENU', key: menuSlot(menu.section, menu.label), definition: { ...menu } });
  }
  for (const permission of manifest.permissions ?? []) {
    entries.push({ kind: 'PERMISSION', key: permission.key, definition: { ...permission } });
  }
  for (const workflow of manifest.workflows ?? []) {
    entries.push({ kind: 'WORKFLOW', key: workflow.key, definition: { ...workflow } });
  }
  return entries;
}

/** JSON with object keys sorted, so equal manifests hash equally however they were formatted. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    return `{${Object.keys(obj)
      .filter((key) => obj[key] !== undefined)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(obj[key])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value);
}

export function manifestHash(manifest: ExtensionManifest): string {
  return createHash('sha256').update(canonicalJson(manifest)).digest('hex');
}
