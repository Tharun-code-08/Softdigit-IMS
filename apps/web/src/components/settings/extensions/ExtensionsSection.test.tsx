import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ExtensionsSection } from './ExtensionsSection';

vi.mock('@/hooks/use-extensions', () => ({
  useExtensions: () => ({
    isLoading: false,
    isError: false,
    data: [{ id: '1', extensionId: 'clinic', name: 'Clinic', version: '1.0.0', status: 'ENABLED', requiredModules: [], compatibility: null, installedAt: null, updatedAt: null }],
  }),
}));
vi.mock('./ExtensionAuditHistory', () => ({ ExtensionAuditHistory: () => null }));
vi.mock('./InstallExtensionDialog', () => ({ InstallExtensionDialog: () => null }));
vi.mock('./ExtensionDetailSheet', () => ({
  ExtensionDetailSheet: ({ extensionId }: { extensionId: string | null }) => <output data-testid="detail">{extensionId}</output>,
}));

describe('ExtensionsSection rows', () => {
  it('opens an extension from anywhere on the row', () => {
    render(<ExtensionsSection />);
    expect(screen.getByTestId('detail')).toBeEmptyDOMElement();
    fireEvent.click(screen.getByText('1.0.0'));
    expect(screen.getByTestId('detail').textContent).toBe('clinic');
  });
});
