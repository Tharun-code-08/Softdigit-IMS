import { useState } from 'react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { apiError, useInstallTemplate, useOnboarding, usePublishConfig, useTemplatePreview, useTemplates, useTenantConfig, type TemplateSummary } from '@/api/onboarding';
import { downloadFromApi } from '@/api/imports';
import { AppLayout } from '@/components/AppLayout';
import { ConfirmDialog, EmptyState, LoadingSkeleton, PageHeader } from '@/components/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { AlertTriangle, Download, Eye, Lock, Shapes } from '@/components/ui/icons';
import { getApiErrorMessage } from '@/lib/api-error';

const INSTALL_TONE = { DRAFTED: 'info', PUBLISHED: 'success', SUPERSEDED: 'secondary' } as const;
const INSTALL_LABEL = { DRAFTED: 'Installed, not published', PUBLISHED: 'Live', SUPERSEDED: 'Replaced' } as const;

/** Industry template gallery: browse, compare, preview, install into drafts, publish. */
export function TemplateGalleryPage() {
  const onboarding = useOnboarding();
  const templates = useTemplates();
  const config = useTenantConfig();
  const [previewKey, setPreviewKey] = useState<string | null>(null);
  const [compare, setCompare] = useState<string[]>([]);
  const [publishing, setPublishing] = useState(false);
  const [applyNumbering, setApplyNumbering] = useState(true);
  const publish = usePublishConfig();
  const canManage = onboarding.data?.canManage ?? false;
  const list = templates.data?.templates ?? [];
  const drafted = list.find((t) => t.installation?.status === 'DRAFTED');

  const toggleCompare = (key: string) => setCompare((c) => (c.includes(key) ? c.filter((k) => k !== key) : c.length >= 3 ? c : [...c, key]));

  const doPublish = async () => {
    try {
      const result = await publish.mutateAsync({ expectedBaseVersion: config.data?.activeVersion ?? 0, applyNumbering, note: `Template ${drafted?.label ?? ''}` });
      toast.success(`Configuration version ${result.version} is live${result.numbering.applied.length ? `; numbering applied to ${result.numbering.applied.join(', ')}` : ''}`);
      setPublishing(false);
    } catch (err) {
      toast.error(getApiErrorMessage(err, 'Could not publish'));
    }
  };

  return (
    <AppLayout>
      <PageHeader title="Industry templates" description="Start from a configuration made for your industry. Every change is previewed, and nothing goes live until you publish." />
      {templates.isLoading ? (
        <LoadingSkeleton />
      ) : templates.error ? (
        <p className="text-sm text-destructive" role="alert">
          {getApiErrorMessage(templates.error, 'Could not load templates')}
        </p>
      ) : list.length === 0 ? (
        <EmptyState icon={Shapes} title="No templates available" />
      ) : (
        <div className="space-y-6">
          {!templates.data?.templatesAllowed && (
            <p className="flex items-center gap-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm dark:border-amber-500/30 dark:bg-amber-500/10" role="status">
              <Lock className="h-4 w-4" /> Templates are not included in your plan. You can browse them, but not install them.
            </p>
          )}
          {drafted && canManage && (
            <Card className="border-primary">
              <CardContent className="flex flex-col gap-3 py-4 sm:flex-row sm:items-center sm:justify-between">
                <p className="text-sm">
                  <span className="font-medium">{drafted.label}</span> is installed in your drafts but not live yet.
                </p>
                <Button onClick={() => setPublishing(true)}>Review and publish</Button>
              </CardContent>
            </Card>
          )}
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {list.map((t) => (
              <TemplateCard key={t.key} template={t} comparing={compare.includes(t.key)} onCompare={() => toggleCompare(t.key)} onPreview={() => setPreviewKey(t.key)} />
            ))}
          </div>
          {compare.length === 1 && <p className="text-sm text-muted-foreground" role="status">Choose one or two more templates to compare them side by side.</p>}
          {compare.length >= 2 && <CompareTable templates={list.filter((t) => compare.includes(t.key))} />}
        </div>
      )}

      {previewKey && <PreviewDialog templateKey={previewKey} canInstall={canManage && !!templates.data?.templatesAllowed} onClose={() => setPreviewKey(null)} />}

      <ConfirmDialog
        open={publishing}
        onOpenChange={setPublishing}
        title={`Publish ${drafted?.label ?? 'the template'}?`}
        description={
          <span className="block space-y-3">
            <span className="block">The new module set becomes live for everyone. The previous version stays available to roll back to.</span>
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" className="mt-1" checked={applyNumbering} onChange={(e) => setApplyNumbering(e.target.checked)} />
              <span>Also apply the template’s document numbering to series you have not customised.</span>
            </label>
          </span>
        }
        confirmLabel="Publish"
        loading={publish.isPending}
        onConfirm={doPublish}
      />
    </AppLayout>
  );
}

function TemplateCard({ template: t, comparing, onCompare, onPreview }: { template: TemplateSummary; comparing: boolean; onCompare: () => void; onPreview: () => void }) {
  return (
    <Card className="flex flex-col">
      <CardHeader>
        <div className="flex items-start justify-between gap-2">
          <CardTitle className="text-base">{t.label}</CardTitle>
          <Badge variant="outline">v{t.version}</Badge>
        </div>
        <CardDescription>{t.description}</CardDescription>
      </CardHeader>
      <CardContent className="flex-1 space-y-3 text-sm">
        <p className="text-xs text-muted-foreground">{t.industry}</p>
        <div className="flex flex-wrap gap-1">
          {t.supportedModules.slice(0, 8).map((m) => (
            <Badge key={m.key} variant="secondary">
              {m.label}
            </Badge>
          ))}
          {t.supportedModules.length > 8 && <Badge variant="outline">+{t.supportedModules.length - 8}</Badge>}
        </div>
        {t.planLockedModules.length > 0 && (
          <p className="flex items-center gap-1 text-xs text-amber-700 dark:text-amber-300">
            <Lock className="h-3 w-3" /> {t.planLockedModules.length} module(s) need a higher plan
          </p>
        )}
        {t.installation && (
          <Badge variant={INSTALL_TONE[t.installation.status]}>
            {INSTALL_LABEL[t.installation.status]}
            {t.installation.upgradeAvailable ? ' · update available' : ''}
          </Badge>
        )}
      </CardContent>
      <CardFooter className="flex flex-wrap gap-2">
        <Button size="sm" onClick={onPreview}>
          <Eye /> Preview
        </Button>
        <Button size="sm" variant={comparing ? 'secondary' : 'outline'} onClick={onCompare} aria-pressed={comparing}>
          {comparing ? 'Comparing' : 'Compare'}
        </Button>
      </CardFooter>
    </Card>
  );
}

function CompareTable({ templates }: { templates: TemplateSummary[] }) {
  const moduleKeys = [...new Set(templates.flatMap((t) => Object.keys(t.modules)))].sort();
  const moduleLabel = new Map(templates.flatMap((t) => t.supportedModules.map((m) => [m.key, m.label] as const)));
  const rows: [string, (t: TemplateSummary) => string][] = [
    ['Industry', (t) => t.industry],
    ['Default tax rate', (t) => (t.catalog ? `${t.catalog.tax.defaultRate}% (${t.catalog.tax.regime})` : '—')],
    ['Units', (t) => t.catalog?.units.join(', ') ?? '—'],
    ['Categories', (t) => t.catalog?.categories.join(', ') ?? '—'],
    ['Payment methods', (t) => t.catalog?.paymentMethods.join(', ') ?? '—'],
  ];
  return (
    <section aria-labelledby="compare-heading" className="space-y-2">
      <h2 id="compare-heading" className="text-base font-semibold">
        Compare templates
      </h2>
      <div className="overflow-x-auto rounded-lg border">
        <table className="w-full text-sm">
          <thead className="bg-muted/50">
            <tr>
              <th scope="col" className="p-2 text-left">
                &nbsp;
              </th>
              {templates.map((t) => (
                <th key={t.key} scope="col" className="p-2 text-left">
                  {t.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map(([label, value]) => (
              <tr key={label} className="border-t align-top">
                <th scope="row" className="p-2 text-left font-medium">
                  {label}
                </th>
                {templates.map((t) => (
                  <td key={t.key} className="p-2">
                    {value(t)}
                  </td>
                ))}
              </tr>
            ))}
            {moduleKeys.map((key) => (
              <tr key={key} className="border-t">
                <th scope="row" className="p-2 text-left font-normal text-muted-foreground">
                  {moduleLabel.get(key) ?? key}
                </th>
                {templates.map((t) => (
                  <td key={t.key} className="p-2">
                    {t.modules[key] === undefined ? 'Unchanged' : t.modules[key].enabled ? 'On' : 'Off'}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function PreviewDialog({ templateKey, canInstall, onClose }: { templateKey: string; canInstall: boolean; onClose: () => void }) {
  const preview = useTemplatePreview(templateKey);
  const install = useInstallTemplate();
  const [confirmOverwrite, setConfirmOverwrite] = useState(false);
  const [reinstall, setReinstall] = useState(false);
  const p = preview.data;

  const doInstall = async () => {
    if (!p) return;
    try {
      await install.mutateAsync({ key: templateKey, templateVersion: p.template.version, expectedBaseVersion: p.baseVersion, confirmOverwrite, reinstall });
      toast.success(`${p.template.label} installed in drafts. Review and publish it to make it live.`);
      onClose();
    } catch (err) {
      const e = apiError(err);
      if (e.code === 'TEMPLATE_ALREADY_INSTALLED') {
        setReinstall(true);
        toast.message('This version is already installed. Install again to reapply it.');
      } else if (e.code === 'TEMPLATE_OVERWRITE_CONFIRMATION_REQUIRED') toast.error('Confirm that the template may overwrite your changed settings.');
      else if (e.code === 'TEMPLATE_VERSION_CONFLICT' || e.code === 'CONFIG_VERSION_CONFLICT') {
        toast.error('The template or your configuration changed. The preview has been refreshed; review it again.');
        preview.refetch();
      } else toast.error(getApiErrorMessage(err, 'Could not install the template'));
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{p ? `${p.template.label} (v${p.template.version})` : 'Template preview'}</DialogTitle>
          <DialogDescription>{p?.template.description ?? 'Loading what this template would change…'}</DialogDescription>
        </DialogHeader>
        {preview.isLoading || !p ? (
          preview.error ? <p className="text-sm text-destructive">{getApiErrorMessage(preview.error, 'Could not load the preview')}</p> : <LoadingSkeleton rows={4} />
        ) : (
          <div className="space-y-4 text-sm">
            {p.conflicts.length > 0 && (
              <div role="alert" className="rounded-md border border-amber-300 bg-amber-50 p-3 dark:border-amber-500/30 dark:bg-amber-500/10">
                <p className="flex items-center gap-2 font-medium">
                  <AlertTriangle className="h-4 w-4" /> This template changes {p.conflicts.length} setting(s) you already chose
                </p>
                <ul className="mt-2 list-disc pl-5">
                  {p.conflicts.map((c) => (
                    <li key={c.moduleKey}>
                      {c.label}: yours is {c.current.enabled === null ? 'default' : c.current.enabled ? 'on' : 'off'}, the template sets it {c.template.enabled ? 'on' : 'off'}
                    </li>
                  ))}
                </ul>
                <label className="mt-2 flex items-center gap-2">
                  <input type="checkbox" checked={confirmOverwrite} onChange={(e) => setConfirmOverwrite(e.target.checked)} /> Overwrite my settings with the template’s
                </label>
              </div>
            )}
            <section>
              <h3 className="font-medium">Changes to the live configuration ({p.changes.length})</h3>
              {p.changes.length === 0 ? (
                <p className="text-muted-foreground">None: your configuration already matches.</p>
              ) : (
                <ul className="mt-1 max-h-48 overflow-auto rounded border p-2 font-mono text-xs">
                  {p.changes.map((c) => (
                    <li key={c.path}>
                      {c.path}: {JSON.stringify(c.before)} → {JSON.stringify(c.after)}
                    </li>
                  ))}
                </ul>
              )}
            </section>
            {p.issues.length > 0 && (
              <p className="text-destructive" role="alert">
                {p.issues.map((i) => i.message).join('; ')}
              </p>
            )}
            {p.planLockedModules.length > 0 && <p className="text-amber-700 dark:text-amber-300">Needs a higher plan to use: {p.planLockedModules.join(', ')}</p>}
            {p.template.catalog && (
              <section className="grid gap-2 sm:grid-cols-2">
                <div>
                  <h3 className="font-medium">Suggested categories</h3>
                  <p className="text-muted-foreground">{p.template.catalog.categories.join(', ')}</p>
                </div>
                <div>
                  <h3 className="font-medium">Units of measure</h3>
                  <p className="text-muted-foreground">{p.template.catalog.units.join(', ')}</p>
                </div>
                <div>
                  <h3 className="font-medium">Tax defaults</h3>
                  <p className="text-muted-foreground">
                    {p.template.catalog.tax.regime}, default {p.template.catalog.tax.defaultRate}%
                  </p>
                </div>
                <div>
                  <h3 className="font-medium">Required modules</h3>
                  <p className="text-muted-foreground">{p.requiredModules.join(', ') || '—'}</p>
                </div>
              </section>
            )}
            {p.numbering.length > 0 && (
              <section>
                <h3 className="font-medium">Document numbering (applied on publish, if you choose)</h3>
                <ul className="mt-1 text-xs">
                  {p.numbering.map((n) => (
                    <li key={n.docType}>
                      {n.label}: {n.current ?? '—'} → {n.template}
                      {n.customized ? ' (you customised this; it will be kept)' : ''}
                    </li>
                  ))}
                </ul>
              </section>
            )}
            <section className="flex flex-wrap gap-2">
              <span className="font-medium">Sample import files:</span>
              {(['PRODUCTS', 'CUSTOMERS', 'OPENING_STOCK'] as const).map((d) => (
                <Button key={d} size="sm" variant="ghost" onClick={() => downloadFromApi(`/imports/templates/${d}?format=xlsx&template=${templateKey}`, `${d.toLowerCase()}-sample.xlsx`).catch((err) => toast.error(getApiErrorMessage(err, 'Download failed')))}>
                  <Download /> {d.charAt(0) + d.slice(1).toLowerCase().replace('_', ' ')}
                </Button>
              ))}
            </section>
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Close
          </Button>
          {canInstall && p && (
            <Button onClick={doInstall} disabled={install.isPending || p.issues.length > 0 || (p.conflicts.length > 0 && !confirmOverwrite)}>
              {install.isPending ? 'Installing…' : reinstall ? 'Install again' : 'Install into drafts'}
            </Button>
          )}
          {!canInstall && (
            <Button asChild variant="ghost">
              <Link to="/onboarding">Back to onboarding</Link>
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export default TemplateGalleryPage;
