import { useState } from 'react';
import { QueryErrorLine } from '@/components/shared/query-state';
import { LoadingSkeleton } from '@/components/shared/loading-skeleton';
import { useConfirm } from '@/hooks/use-confirm';
import { useMutation, useQueryClient, type UseQueryResult } from '@tanstack/react-query';
import { toast } from 'sonner';
import { integrationKeys, integrationsApi, type Secret } from '@/api/integrations';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { KeyRound, Loader2, Plus, Trash2 } from '@/components/ui/icons';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { getApiErrorMessage } from '@/lib/api-error';
import { formatWhen } from './integration-format';
import { removeIn, useOptimisticMutation } from '@/lib/optimistic';

/** Adds a secret, or replaces one's value (a new version). The value is sent once and never shown again. */
function SecretDialog({ open, onOpenChange, replacing }: { open: boolean; onOpenChange: (open: boolean) => void; replacing: string | null }) {
  const queryClient = useQueryClient();
  const [name, setName] = useState('');
  const [value, setValue] = useState('');
  const secretName = replacing ?? name.trim();
  const close = () => {
    setName('');
    setValue('');
    onOpenChange(false);
  };
  const save = useMutation({
    mutationFn: () => integrationsApi.putSecret(secretName, value),
    onSuccess: () => {
      toast.success(`Secret ${secretName} saved`);
      close();
      void queryClient.invalidateQueries({ queryKey: integrationKeys.secrets });
    },
    onError: (err) => toast.error(getApiErrorMessage(err, 'The secret could not be saved')),
  });
  return (
    <Dialog open={open} onOpenChange={(next) => (next ? onOpenChange(true) : close())}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{replacing ? `Replace ${replacing}` : 'Add a secret'}</DialogTitle>
          <DialogDescription>Encrypted in the vault. Connections refer to it by name; its value is never shown again.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          {!replacing && (
            <div className="space-y-1.5">
              <Label htmlFor="secret-name">Name</Label>
              <Input id="secret-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="SHOPIFY_CLIENT_SECRET" />
            </div>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="secret-value">Value</Label>
            <Input id="secret-value" type="password" autoComplete="off" value={value} onChange={(e) => setValue(e.target.value)} />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={close}>
            Cancel
          </Button>
          <Button onClick={() => save.mutate()} disabled={save.isPending || !secretName || !value}>
            {save.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** The company's vault secrets: names and use only, never their values. */
export function SecretsCard({ canChange, secrets }: { canChange: boolean; secrets: UseQueryResult<Secret[]> }) {
  const { confirm, confirmDialog } = useConfirm();
  const queryClient = useQueryClient();
  const [dialog, setDialog] = useState<{ open: boolean; replacing: string | null }>({ open: false, replacing: null });
  const remove = useOptimisticMutation({
    mutationFn: (name: string) => integrationsApi.deleteSecret(name),
    optimistic: (name) => removeIn(integrationKeys.secrets, (row) => row.name === name),
    onSuccess: (_r, name) => {
      toast.success(`Secret ${name} deleted`);
      void queryClient.invalidateQueries({ queryKey: integrationKeys.secrets });
    },
    onError: (err) => toast.error(getApiErrorMessage(err, 'The secret could not be deleted')),
  });
  const rows = secrets.data ?? [];
  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between space-y-0">
        <CardTitle className="flex items-center gap-2 text-base">
          <KeyRound className="h-4 w-4" />
          Secret vault
        </CardTitle>
        {canChange && (
          <Button size="sm" variant="outline" onClick={() => setDialog({ open: true, replacing: null })}>
            <Plus className="h-4 w-4" />
            Add secret
          </Button>
        )}
      </CardHeader>
      <CardContent>
        {confirmDialog}
        {secrets.isError ? (
          <QueryErrorLine error={secrets.error} what="secrets" onRetry={() => void secrets.refetch()} />
        ) : secrets.isLoading ? (
          <LoadingSkeleton rows={3} cols={4} />
        ) : rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">No secrets yet. Store API keys, tokens and client secrets here; connections refer to them by name.</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead>
                <TableHead>Version</TableHead>
                <TableHead>Last used</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((s) => (
                <TableRow key={s.name}>
                  <TableCell className="font-mono text-sm">{s.name}</TableCell>
                  <TableCell>{s.version}</TableCell>
                  <TableCell className="text-sm">{formatWhen(s.lastUsedAt)}</TableCell>
                  <TableCell className="text-right">
                    {canChange && (
                      <div className="flex justify-end gap-1.5">
                        <Button size="sm" variant="outline" onClick={() => setDialog({ open: true, replacing: s.name })}>
                          Replace
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          aria-label={`Delete ${s.name}`}
                          disabled={remove.isPending}
                          onClick={async () => {
                            const ok = await confirm({ title: `Delete the secret ${s.name}?`, description: 'Connections that use it will stop working.', confirmLabel: 'Delete secret', variant: 'destructive' });
                            if (ok) remove.mutate(s.name);
                          }}
                        >
                          <Trash2 className="h-4 w-4" aria-hidden="true" />
                        </Button>
                      </div>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
      <SecretDialog open={dialog.open} replacing={dialog.replacing} onOpenChange={(open) => setDialog((d) => ({ ...d, open }))} />
    </Card>
  );
}
