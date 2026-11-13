import { useState } from 'react';
import { PageHeader } from '@/components/shared/page-header';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Plus } from '@/components/ui/icons';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useExtensions } from '@/hooks/use-extensions';
import { getApiErrorMessage } from '@/lib/api-error';
import { ExtensionAuditHistory } from './ExtensionAuditHistory';
import { ExtensionDetailSheet } from './ExtensionDetailSheet';
import { InstallExtensionDialog } from './InstallExtensionDialog';
import { STATUS_LABEL, STATUS_VARIANT, formatWhen } from './extension-format';

/** Settings → Customization → Extensions (#196): this company's declarative extensions. */
export function ExtensionsSection() {
  const { data: extensions = [], isLoading, isError, error } = useExtensions();
  const [installOpen, setInstallOpen] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);

  return (
    <div className="space-y-4">
      <Card>
        <CardContent className="pt-6">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <PageHeader
              title="Extensions"
              description="Industry-specific screens, fields, menus and workflows for this company. Extensions are validated declarations: they never run code and never grant more than your roles allow."
              showBreadcrumbs={false}
            />
            <Button size="sm" onClick={() => setInstallOpen(true)}>
              <Plus className="mr-1 h-4 w-4" aria-hidden />
              Install extension
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Installed extensions</CardTitle>
        </CardHeader>
        <CardContent>
          <Table aria-label="Installed extensions">
            <TableHeader>
              <TableRow>
                <TableHead>Extension</TableHead>
                <TableHead>Version</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Required modules</TableHead>
                <TableHead>Compatibility</TableHead>
                <TableHead>Installed</TableHead>
                <TableHead>Last updated</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {isLoading && (
                <TableRow>
                  <TableCell colSpan={7} className="py-8 text-center text-muted-foreground">
                    Loading extensions…
                  </TableCell>
                </TableRow>
              )}
              {isError && (
                <TableRow>
                  <TableCell colSpan={7} className="py-8 text-center text-destructive">
                    {getApiErrorMessage(error, 'Could not load extensions')}
                  </TableCell>
                </TableRow>
              )}
              {!isLoading && !isError && extensions.length === 0 && (
                <TableRow>
                  <TableCell colSpan={7} className="py-8 text-center text-muted-foreground">
                    No extensions installed. Install one from a manifest your provider supplied.
                  </TableCell>
                </TableRow>
              )}
              {extensions.map((ext) => (
                <TableRow
                  key={ext.id}
                  className="cursor-pointer"
                  tabIndex={0}
                  onClick={() => setSelected(ext.extensionId)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setSelected(ext.extensionId);
                    }
                  }}
                  aria-label={`Open ${ext.name}`}
                >
                  <TableCell>
                    <div className="font-medium">{ext.name}</div>
                    <div className="font-mono text-xs text-muted-foreground">{ext.extensionId}</div>
                  </TableCell>
                  <TableCell>{ext.version ?? '—'}</TableCell>
                  <TableCell>
                    <Badge variant={STATUS_VARIANT[ext.status]}>{STATUS_LABEL[ext.status]}</Badge>
                  </TableCell>
                  <TableCell className="text-sm text-muted-foreground">{ext.requiredModules.join(', ') || 'None'}</TableCell>
                  <TableCell>
                    {ext.status === 'UNINSTALLED' || !ext.compatibility ? (
                      <span className="text-sm text-muted-foreground">—</span>
                    ) : ext.compatibility.status === 'compatible' ? (
                      <Badge variant="success">Compatible</Badge>
                    ) : (
                      <Badge variant="destructive" title={ext.compatibility.issues.map((i) => i.message).join('\n')}>
                        {ext.compatibility.issues.length} issue(s)
                      </Badge>
                    )}
                  </TableCell>
                  <TableCell className="whitespace-nowrap text-sm">{formatWhen(ext.installedAt)}</TableCell>
                  <TableCell className="whitespace-nowrap text-sm">{formatWhen(ext.updatedAt)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Extension history</CardTitle>
        </CardHeader>
        <CardContent>
          <ExtensionAuditHistory showExtension />
        </CardContent>
      </Card>

      <InstallExtensionDialog open={installOpen} onOpenChange={setInstallOpen} />
      <ExtensionDetailSheet extensionId={selected} onOpenChange={(open) => !open && setSelected(null)} />
    </div>
  );
}
