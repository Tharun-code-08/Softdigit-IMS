import example from './examples/pharma-cold-chain.extension.json';
import { heldExtensionPermissions, holdsExtensionPermission } from './extension-access';
import type { ExtensionManifest } from './manifest/extension-manifest.schema';

const manifest = example as ExtensionManifest;

describe('extension permissions', () => {
  it('are held only with every system permission they are granted by', () => {
    expect(holdsExtensionPermission(manifest, 'cold_chain.read', new Set(['goods_receipt:read', 'storage_location:read']))).toBe(true);
    expect(holdsExtensionPermission(manifest, 'cold_chain.read', new Set(['goods_receipt:read']))).toBe(false);
    expect(holdsExtensionPermission(manifest, 'cold_chain.review', new Set(['goods_receipt:create']))).toBe(false);
  });

  it('honour the wildcard of existing roles', () => {
    expect(heldExtensionPermissions(manifest, new Set(['*']))).toEqual(new Set(['cold_chain.read', 'cold_chain.record', 'cold_chain.review']));
  });

  it('are never held when undeclared, whatever the user holds', () => {
    expect(holdsExtensionPermission(manifest, 'cold_chain.admin', new Set(['*']))).toBe(false);
  });

  it('cannot be granted by a manifest that names no system permission', () => {
    const empty = { ...manifest, permissions: [{ key: 'cold_chain.read', label: 'x', grantedBy: [] }] } as ExtensionManifest;
    expect(holdsExtensionPermission(empty, 'cold_chain.read', new Set(['*']))).toBe(false);
  });

  it('give a viewer nothing beyond their role', () => {
    expect(heldExtensionPermissions(manifest, new Set(['product:read', 'report:view']))).toEqual(new Set());
  });
});
