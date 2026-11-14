import { Badge } from '@/components/ui/badge';
import { AlertTriangle, CheckCircle2, HelpCircle, XCircle } from '@/components/ui/icons';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import type { CompatibilityCheck, ManifestIssue, ManifestWarning, ValidationReport } from '@/api/extensions';

const CHECK_LABELS: Record<CompatibilityCheck['check'], string> = {
  manifestSchema: 'Manifest schema',
  appVersion: 'Application version',
  moduleRegistry: 'Module registry',
  configSchema: 'Configuration schema',
  capabilities: 'Capabilities',
  requiredModules: 'Required modules',
};

export function CompatibilityTable({ checks }: { checks: CompatibilityCheck[] }) {
  if (!checks.length) return null;
  return (
    <Table aria-label="Compatibility checks">
      <TableHeader>
        <TableRow>
          <TableHead>Check</TableHead>
          <TableHead>Requires</TableHead>
          <TableHead>This company</TableHead>
          <TableHead className="text-right">Result</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {checks.map((check) => (
          <TableRow key={check.check}>
            <TableCell className="font-medium">{CHECK_LABELS[check.check] ?? check.check}</TableCell>
            <TableCell className="text-sm text-muted-foreground">{check.required}</TableCell>
            <TableCell className="text-sm text-muted-foreground">{check.current}</TableCell>
            <TableCell className="text-right">
              {check.status === 'ok' && (
                <Badge variant="success" className="gap-1">
                  <CheckCircle2 className="h-3 w-3" aria-hidden />
                  Compatible
                </Badge>
              )}
              {check.status === 'failed' && (
                <Badge variant="destructive" className="gap-1">
                  <XCircle className="h-3 w-3" aria-hidden />
                  Incompatible
                </Badge>
              )}
              {check.status === 'unverified' && (
                <Badge variant="warning" className="gap-1">
                  <HelpCircle className="h-3 w-3" aria-hidden />
                  Not verified
                </Badge>
              )}
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

export function ManifestIssueTable({ issues }: { issues: ManifestIssue[] }) {
  if (!issues.length) return null;
  return (
    <div role="alert" className="rounded-lg border border-destructive/40">
      <p className="flex items-center gap-2 border-b border-destructive/30 bg-destructive/5 px-3 py-2 text-sm font-medium text-destructive">
        <XCircle className="h-4 w-4" aria-hidden />
        {issues.length === 1 ? '1 problem must be fixed' : `${issues.length} problems must be fixed`}
      </p>
      <Table aria-label="Validation errors">
        <TableHeader>
          <TableRow>
            <TableHead className="w-[30%]">Location</TableHead>
            <TableHead className="w-[22%]">Code</TableHead>
            <TableHead>Explanation</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {issues.map((issue, i) => (
            <TableRow key={`${issue.path}-${issue.code}-${i}`}>
              <TableCell className="font-mono text-xs break-all">{issue.path}</TableCell>
              <TableCell className="font-mono text-xs">{issue.code}</TableCell>
              <TableCell className="text-sm">{issue.message}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

export function ManifestWarnings({ warnings }: { warnings: ManifestWarning[] }) {
  if (!warnings.length) return null;
  return (
    <ul className="space-y-1 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300">
      {warnings.map((warning, i) => (
        <li key={`${warning.path}-${i}`} className="flex gap-2">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <span>
            <span className="font-mono text-xs">{warning.path}</span> — {warning.message}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** The full result of a validation preview: what the manifest adds, what is wrong, and compatibility. */
export function ExtensionValidationReport({ report }: { report: ValidationReport }) {
  return (
    <div className="space-y-4">
      {report.valid ? (
        <div className="flex items-start gap-2 rounded-lg border border-green-200 bg-green-50 px-3 py-2 text-sm text-green-900 dark:border-green-500/30 dark:bg-green-500/10 dark:text-green-300">
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <span>
            <strong>{report.extensionId}</strong> {report.version} is valid and can be {report.operation === 'upgrade' ? 'upgraded' : 'installed'}.
            {report.installed && ` Currently installed: ${report.installed.version} (${report.installed.status.toLowerCase()}).`}
          </span>
        </div>
      ) : null}
      {report.summary && (
        <dl className="grid grid-cols-3 gap-3 text-sm sm:grid-cols-6">
          {(
            [
              ['Entities', report.summary.entities],
              ['Fields', report.summary.fields],
              ['Screens', report.summary.screens],
              ['Menu entries', report.summary.menus],
              ['Permissions', report.summary.permissions],
              ['Workflows', report.summary.workflows],
            ] as const
          ).map(([label, value]) => (
            <div key={label} className="rounded-md border px-2 py-1.5">
              <dt className="text-xs text-muted-foreground">{label}</dt>
              <dd className="font-semibold">{value}</dd>
            </div>
          ))}
        </dl>
      )}
      {report.summary && report.summary.requiredModules.length > 0 && (
        <p className="text-sm text-muted-foreground">Requires: {report.summary.requiredModules.join(', ')}</p>
      )}
      <ManifestIssueTable issues={report.errors} />
      <ManifestWarnings warnings={report.warnings} />
      <CompatibilityTable checks={report.compatibility} />
    </div>
  );
}
