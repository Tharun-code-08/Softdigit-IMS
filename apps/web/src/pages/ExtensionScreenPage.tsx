import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { AppLayout } from '@/components/AppLayout';
import { PageHeader } from '@/components/shared/page-header';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { CustomFieldControl } from '@/components/shared/custom-fields-section';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { ArrowLeft, Loader2, Plus, Save } from '@/components/ui/icons';
import { Label } from '@/components/ui/label';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import {
  extensionRuntimeApi,
  recordErrorsFromApi,
  type ExtensionRecord,
  type ExtensionScreenDefinition,
  type ScreenAction,
} from '@/api/extensions';
import { useDocumentTitleOverride } from '@/hooks/use-document-title-override';
import { useExtensionRecord, useExtensionRecords, useExtensionScreen, useRecordMutation } from '@/hooks/use-extensions';
import { getApiErrorMessage } from '@/lib/api-error';
import { formatCustomFieldValue, initialCustomFieldValues, validateCustomFields, type CustomFieldValues } from '@/lib/custom-fields';

type Def = ExtensionScreenDefinition;

const screenPath = (def: Def, key: string, recordId?: string) =>
  `/extensions/${def.extension.id}/${key}${recordId ? `?record=${encodeURIComponent(recordId)}` : ''}`;

function fieldsOf(def: Def, keys: string[] | undefined) {
  const byKey = new Map(def.fields.map((f) => [f.fieldKey, f]));
  return (keys ?? []).map((k) => byKey.get(k)).filter((f): f is Def['fields'][number] => Boolean(f));
}

function screenOfType(def: Def, type: 'list' | 'form' | 'detail') {
  return def.screens.find((s) => s.type === type);
}

function openTarget(def: Def, action: ScreenAction) {
  return def.screens.find((s) => s.key === action.target);
}

function StateBadge({ record }: { record: Pick<ExtensionRecord, 'state' | 'stateLabel'> }) {
  if (!record.state) return null;
  return <Badge variant="secondary">{record.stateLabel ?? record.state}</Badge>;
}

// ─── List ────────────────────────────────────────────────────────────────────

function ListScreen({ def }: { def: Def }) {
  const navigate = useNavigate();
  const { data, isLoading, isError, error } = useExtensionRecords(def.extension.id, def.entity.key, true);
  const [more, setMore] = useState<ExtensionRecord[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  useEffect(() => {
    setMore([]);
    setCursor(data?.nextCursor ?? null);
  }, [data]);

  const columns = fieldsOf(def, def.screen.columns);
  const createAction = def.screen.actions.find((a) => a.action === 'screen.open' && openTarget(def, a)?.type === 'form');
  const openAction = def.screen.actions.find((a) => a.action === 'screen.open' && openTarget(def, a)?.type === 'detail');
  const rows = [...(data?.items ?? []), ...more];

  const loadMore = async () => {
    if (!cursor) return;
    setLoadingMore(true);
    try {
      const page = await extensionRuntimeApi.list(def.extension.id, def.entity.key, cursor);
      setMore((current) => [...current, ...page.items]);
      setCursor(page.nextCursor);
    } catch (err) {
      toast.error(getApiErrorMessage(err, 'Could not load more records'));
    } finally {
      setLoadingMore(false);
    }
  };

  return (
    <Card>
      <CardContent className="space-y-4 pt-6">
        <div className="flex justify-end">
          {createAction && (
            <Button size="sm" onClick={() => navigate(screenPath(def, createAction.target!))}>
              <Plus className="mr-1 h-4 w-4" aria-hidden />
              {createAction.label}
            </Button>
          )}
        </div>
        <Table aria-label={def.entity.pluralLabel}>
          <TableHeader>
            <TableRow>
              {columns.map((field) => (
                <TableHead key={field.fieldKey}>{field.label}</TableHead>
              ))}
              {def.workflow && <TableHead>Status</TableHead>}
            </TableRow>
          </TableHeader>
          <TableBody>
            {isLoading && (
              <TableRow>
                <TableCell colSpan={columns.length + 1} className="py-8 text-center text-muted-foreground">
                  Loading…
                </TableCell>
              </TableRow>
            )}
            {isError && (
              <TableRow>
                <TableCell colSpan={columns.length + 1} className="py-8 text-center text-destructive">
                  {getApiErrorMessage(error, 'Could not load records')}
                </TableCell>
              </TableRow>
            )}
            {!isLoading && !isError && rows.length === 0 && (
              <TableRow>
                <TableCell colSpan={columns.length + 1} className="py-8 text-center text-muted-foreground">
                  No {def.entity.pluralLabel.toLowerCase()} yet.
                </TableCell>
              </TableRow>
            )}
            {rows.map((record) => {
              const open = openAction ? () => navigate(screenPath(def, openAction.target!, record.id)) : undefined;
              return (
                <TableRow
                  key={record.id}
                  className={open ? 'cursor-pointer' : undefined}
                  tabIndex={open ? 0 : undefined}
                  onClick={open}
                  onKeyDown={(e) => {
                    if (open && (e.key === 'Enter' || e.key === ' ')) {
                      e.preventDefault();
                      open();
                    }
                  }}
                >
                  {columns.map((field) => (
                    <TableCell key={field.fieldKey} className="text-sm">
                      {formatCustomFieldValue(field, record.data[field.fieldKey]) || '—'}
                    </TableCell>
                  ))}
                  {def.workflow && (
                    <TableCell>
                      <StateBadge record={record} />
                    </TableCell>
                  )}
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
        {cursor && (
          <div className="flex justify-center">
            <Button variant="outline" size="sm" onClick={loadMore} disabled={loadingMore}>
              {loadingMore && <Loader2 className="mr-1 h-4 w-4 animate-spin" aria-hidden />}
              Load more
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

// ─── Form ────────────────────────────────────────────────────────────────────

function FormScreen({ def, recordId }: { def: Def; recordId: string | null }) {
  const navigate = useNavigate();
  const existing = useExtensionRecord(def.extension.id, def.entity.key, recordId);
  const fields = useMemo(() => fieldsOf(def, def.screen.fields), [def]);
  const [values, setValues] = useState<CustomFieldValues>(() => initialCustomFieldValues(fields));
  const [errors, setErrors] = useState<Record<string, string>>({});
  useEffect(() => {
    if (existing.data) setValues(initialCustomFieldValues(fields, existing.data.data));
  }, [existing.data, fields]);

  const saveAction = def.screen.actions.find((a) => a.action === (recordId ? 'record.update' : 'record.create'));
  const detail = screenOfType(def, 'detail');
  const list = screenOfType(def, 'list');
  const save = useRecordMutation(() =>
    recordId
      ? extensionRuntimeApi.update(def.extension.id, def.entity.key, recordId, values, existing.data!.revision)
      : extensionRuntimeApi.create(def.extension.id, def.entity.key, values),
  );

  if (recordId && existing.isLoading) return <p className="text-sm text-muted-foreground">Loading…</p>;
  if (recordId && existing.isError) return <p className="text-sm text-destructive">{getApiErrorMessage(existing.error, 'Could not load the record')}</p>;
  if (!saveAction) {
    return <p className="text-sm text-muted-foreground">You can view these records but not {recordId ? 'change' : 'create'} them.</p>;
  }

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const local = validateCustomFields(fields, values);
    setErrors(local);
    if (Object.keys(local).length) return;
    try {
      const saved = await save.mutateAsync(undefined);
      toast.success(`${def.entity.label} saved`);
      if (detail) navigate(screenPath(def, detail.key, saved.id));
      else if (list) navigate(screenPath(def, list.key));
      else navigate(-1);
    } catch (err) {
      const fieldErrors = recordErrorsFromApi(err);
      if (fieldErrors) setErrors(fieldErrors);
      else toast.error(getApiErrorMessage(err, `Could not save the ${def.entity.label.toLowerCase()}`));
    }
  };

  return (
    <Card>
      <CardContent className="pt-6">
        <form onSubmit={submit} className="space-y-4" noValidate>
          <div className="grid gap-4 sm:grid-cols-2">
            {fields.map((field) => {
              const id = `ext-field-${field.fieldKey}`;
              const error = errors[field.fieldKey];
              return (
                <div key={field.fieldKey} className="space-y-1.5">
                  <Label htmlFor={id}>{field.required ? `${field.label} *` : field.label}</Label>
                  <CustomFieldControl
                    field={field}
                    id={id}
                    value={values[field.fieldKey]}
                    invalid={Boolean(error)}
                    onChange={(value) => {
                      setValues((current) => ({ ...current, [field.fieldKey]: value }));
                      setErrors(({ [field.fieldKey]: _drop, ...rest }) => rest);
                    }}
                  />
                  {field.helpText && !error && <p className="text-xs text-muted-foreground">{field.helpText}</p>}
                  {error && (
                    <p id={`${id}-error`} role="alert" className="text-xs text-destructive">
                      {error}
                    </p>
                  )}
                </div>
              );
            })}
          </div>
          <div className="flex justify-end gap-2 max-md:[&>*]:flex-1">
            <Button type="button" variant="outline" onClick={() => navigate(-1)}>
              Cancel
            </Button>
            <Button type="submit" disabled={save.isPending}>
              {save.isPending ? <Loader2 className="mr-1 h-4 w-4 animate-spin" aria-hidden /> : <Save className="mr-1 h-4 w-4" aria-hidden />}
              {saveAction.label}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

// ─── Detail ──────────────────────────────────────────────────────────────────

function DetailScreen({ def, recordId }: { def: Def; recordId: string | null }) {
  const navigate = useNavigate();
  const { data: record, isLoading, isError, error } = useExtensionRecord(def.extension.id, def.entity.key, recordId);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const act = useRecordMutation(async (action: ScreenAction) => {
    if (action.action === 'record.transition') return extensionRuntimeApi.transition(def.extension.id, def.entity.key, record!.id, action.transition!, record!.revision);
    if (action.action === 'record.delete') return extensionRuntimeApi.remove(def.extension.id, def.entity.key, record!.id, record!.revision);
    return null;
  });
  const fields = fieldsOf(def, def.screen.fields);
  const list = screenOfType(def, 'list');

  if (!recordId) return <p className="text-sm text-muted-foreground">No record selected.</p>;
  if (isLoading) return <p className="text-sm text-muted-foreground">Loading…</p>;
  if (isError || !record) return <p className="text-sm text-destructive">{getApiErrorMessage(error, 'Could not load the record')}</p>;

  const available = def.screen.actions.filter((action) => {
    if (action.action !== 'record.transition') return true;
    const transition = def.workflow?.transitions.find((t) => t.key === action.transition);
    return Boolean(transition && record.state && transition.from.includes(record.state));
  });
  const terminal = def.workflow?.states.find((s) => s.key === record.state)?.terminal;

  const run = async (action: ScreenAction) => {
    if (action.action === 'screen.open') {
      navigate(screenPath(def, action.target!, record.id));
      return;
    }
    if (action.action === 'record.delete') {
      setConfirmDelete(true);
      return;
    }
    try {
      await act.mutateAsync(action);
      toast.success(`${action.label}: done`);
    } catch (err) {
      toast.error(getApiErrorMessage(err, `${action.label} failed`));
    }
  };

  return (
    <Card>
      <CardContent className="space-y-6 pt-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <span className="text-lg font-semibold">{record.title ?? def.entity.label}</span>
            <StateBadge record={record} />
          </div>
          <div className="flex flex-wrap gap-2">
            {available
              .filter((a) => !(terminal && a.action === 'screen.open' && openTarget(def, a)?.type === 'form'))
              .map((action) => (
                <Button
                  key={action.key}
                  size="sm"
                  variant={action.action === 'record.delete' ? 'outline' : action.action === 'record.transition' ? 'default' : 'outline'}
                  className={action.action === 'record.delete' ? 'text-destructive' : undefined}
                  disabled={act.isPending}
                  onClick={() => run(action)}
                >
                  {action.label}
                </Button>
              ))}
          </div>
        </div>
        <dl className="grid gap-4 max-md:grid-cols-2 sm:grid-cols-2">
          {fields.map((field) => (
            <div key={field.fieldKey}>
              <dt className="text-xs text-muted-foreground">{field.label}</dt>
              <dd className="text-sm font-medium">{formatCustomFieldValue(field, record.data[field.fieldKey]) || '—'}</dd>
            </div>
          ))}
        </dl>
        <ConfirmDialog
          open={confirmDelete}
          onOpenChange={setConfirmDelete}
          title={`Delete this ${def.entity.label.toLowerCase()}?`}
          description="The record is removed permanently."
          variant="destructive"
          confirmLabel="Delete"
          loading={act.isPending}
          onConfirm={async () => {
            const action = def.screen.actions.find((a) => a.action === 'record.delete')!;
            try {
              await act.mutateAsync(action);
              toast.success(`${def.entity.label} deleted`);
              setConfirmDelete(false);
              if (list) navigate(screenPath(def, list.key));
            } catch (err) {
              toast.error(getApiErrorMessage(err, 'Could not delete the record'));
            }
          }}
        />
      </CardContent>
    </Card>
  );
}

// ─── Page ────────────────────────────────────────────────────────────────────

/**
 * Renders a screen of an enabled tenant extension (#196) from its declaration. The
 * API decides what this user may see and do; this page only draws it.
 */
export function ExtensionScreenPage() {
  // Extension screens are reached from More tools, so that is the active top-level entry.
  return (
    <AppLayout active="More tools">
      <ExtensionScreenContent />
    </AppLayout>
  );
}

function ExtensionScreenContent() {
  const { extensionId = '', screenKey = '' } = useParams();
  const [searchParams] = useSearchParams();
  const recordId = searchParams.get('record');
  const { data: def, isLoading, isError, error } = useExtensionScreen(extensionId, screenKey);
  useDocumentTitleOverride(def?.screen.title);

  if (isLoading) return <p className="p-6 text-sm text-muted-foreground">Loading…</p>;
  if (isError || !def) {
    const status = (error as { response?: { status?: number } })?.response?.status;
    return (
      <div className="space-y-3 p-6">
        <PageHeader title="Not available" showBreadcrumbs={false} />
        <p className="text-sm text-muted-foreground">
          {status === 403 ? 'This screen is not available to you, or its extension is turned off.' : getApiErrorMessage(error, 'This screen could not be loaded.')}
        </p>
        <Link to="/" className="text-sm underline">
          Go to the dashboard
        </Link>
      </div>
    );
  }

  const list = screenOfType(def, 'list');
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <PageHeader
          title={def.screen.title}
          description={def.screen.description ?? def.entity.description ?? undefined}
          breadcrumbs={[
            ...(list ? [{ label: list.title, href: screenPath(def, list.key) }] : []),
            ...(def.screen.type !== 'list' ? [{ label: def.screen.title }] : []),
          ]}
        />
        <div className="flex items-center gap-2">
          <Badge variant="outline" title={`Extension ${def.extension.id}`}>
            {def.extension.name} {def.extension.version}
          </Badge>
          {def.screen.type !== 'list' && list && (
            <Button asChild size="sm" variant="ghost">
              <Link to={screenPath(def, list.key)}>
                <ArrowLeft className="mr-1 h-4 w-4" aria-hidden />
                Back
              </Link>
            </Button>
          )}
        </div>
      </div>
      {def.screen.type === 'list' && <ListScreen def={def} />}
      {def.screen.type === 'form' && <FormScreen key={recordId ?? 'new'} def={def} recordId={recordId} />}
      {def.screen.type === 'detail' && <DetailScreen def={def} recordId={recordId} />}
    </div>
  );
}

