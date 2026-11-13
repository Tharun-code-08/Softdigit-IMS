import { holdsPermission } from '../../common/auth/permission-catalog';
import type { ExtensionManifest } from './manifest/extension-manifest.schema';

/**
 * Whether a user holds an extension permission (#196). The manifest never grants
 * anything: an extension permission is held only by a user who already holds
 * every system permission it is granted by, so an extension can narrow access
 * to its screens but never widen it. Undeclared permissions are never held.
 */
export function holdsExtensionPermission(manifest: ExtensionManifest, permissionKey: string, userPermissions: ReadonlySet<string>): boolean {
  const declared = (manifest.permissions ?? []).find((p) => p.key === permissionKey);
  if (!declared || declared.grantedBy.length === 0) return false;
  return declared.grantedBy.every((system) => holdsPermission(userPermissions, system));
}

/** Every extension permission of the manifest this user holds. */
export function heldExtensionPermissions(manifest: ExtensionManifest, userPermissions: ReadonlySet<string>): Set<string> {
  return new Set((manifest.permissions ?? []).filter((p) => holdsExtensionPermission(manifest, p.key, userPermissions)).map((p) => p.key));
}
