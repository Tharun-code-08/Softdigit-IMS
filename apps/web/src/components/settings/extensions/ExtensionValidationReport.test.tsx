import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { ValidationReport } from '@/api/extensions';
import { ExtensionValidationReport } from './ExtensionValidationReport';

const base: ValidationReport = {
  valid: false,
  operation: 'install',
  extensionId: 'pharma-cold-chain',
  version: '1.0.0',
  manifestHash: null,
  errors: [],
  warnings: [],
  compatibility: [
    { check: 'configSchema', status: 'failed', required: '2', current: '1' },
    { check: 'appVersion', status: 'unverified', required: '>= 1.0.0', current: 'not set' },
  ],
  summary: null,
};

describe('ExtensionValidationReport', () => {
  it('lists each problem with its location, code and explanation', () => {
    render(
      <ExtensionValidationReport
        report={{ ...base, errors: [{ code: 'UNSUPPORTED_CAPABILITY', path: 'capabilities[7]', message: '"payments" is not a supported capability' }] }}
      />,
    );
    const table = screen.getByRole('table', { name: 'Validation errors' });
    expect(within(table).getByText('capabilities[7]')).toBeInTheDocument();
    expect(within(table).getByText('UNSUPPORTED_CAPABILITY')).toBeInTheDocument();
    expect(within(table).getByText('"payments" is not a supported capability')).toBeInTheDocument();
    expect(screen.getByText('1 problem must be fixed')).toBeInTheDocument();
  });

  it('shows compatibility per check', () => {
    render(<ExtensionValidationReport report={base} />);
    const table = screen.getByRole('table', { name: 'Compatibility checks' });
    expect(within(table).getByText('Configuration schema')).toBeInTheDocument();
    expect(within(table).getByText('Incompatible')).toBeInTheDocument();
    expect(within(table).getByText('Not verified')).toBeInTheDocument();
  });

  it('confirms a valid manifest and summarises what it adds', () => {
    render(
      <ExtensionValidationReport
        report={{
          ...base,
          valid: true,
          compatibility: [],
          summary: { entities: 1, fields: 7, screens: 3, menus: 1, permissions: 3, workflows: 1, requiredModules: ['goods-receipts'] },
        }}
      />,
    );
    expect(screen.getByText(/is valid and can be installed/)).toBeInTheDocument();
    expect(screen.getByText('Requires: goods-receipts')).toBeInTheDocument();
    expect(screen.queryByRole('table', { name: 'Validation errors' })).toBeNull();
  });
});
