import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState, type ChangeEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import { apiErrorInfo, errorMessage } from '@/lib/api';
import { configApi, transferApi, type ConfigIssue, type DraftImportResult } from '@/lib/platform-api';
import { Select } from '@/components/ui/Select';

const BUTTON = 'rounded-md border border-slate-300 px-3 py-1.5 text-sm font-medium hover:bg-slate-50 disabled:opacity-50';

function downloadJson(name: string, value: unknown) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(value, null, 2)], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
}

function IssueList({ title, issues }: { title: string; issues: ConfigIssue[] }) {
  return (
    <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4">
      <p className="font-medium text-red-800">{title}</p>
      <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-red-700">
        {issues.map((issue) => (
          <li key={`${issue.path}:${issue.message}`}>
            <code>{issue.path || 'file'}</code>: {issue.message}
          </li>
        ))}
      </ul>
    </div>
  );
}

function ImportResult({ result, companyId }: { result: DraftImportResult; companyId: string }) {
  const { preview, planLocked } = result;
  return (
    <div role="status" className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
      <p className="font-medium">Loaded into drafts. Nothing is live until you publish.</p>
      <p className="text-sm text-slate-600">
        {preview.changes.length} {preview.changes.length === 1 ? 'change' : 'changes'} from the live version.
      </p>
      {planLocked.length > 0 && (
        <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800">
          This company's plan does not include: {planLocked.join(', ')}. They stay locked after publishing.
        </p>
      )}
      {preview.issues.length > 0 && (
        <IssueList title="These must be fixed before publishing" issues={preview.issues} />
      )}
      <Link to={`/tenants/${companyId}/publish`} className="inline-block text-sm font-medium text-slate-900 underline">
        Go to preview and publish
      </Link>
    </div>
  );
}

export function TemplatesPage() {
  const { companyId = '' } = useParams();
  const queryClient = useQueryClient();
  const templates = useQuery({ queryKey: ['templates'], queryFn: () => transferApi.listTemplates() });
  const versions = useQuery({ queryKey: ['versions', companyId], queryFn: () => configApi.listVersions(companyId) });
  const latest = versions.data?.[0]?.version ?? 0;

  const [exportVersion, setExportVersion] = useState(0);
  const [pendingTemplate, setPendingTemplate] = useState<string | null>(null);
  const [file, setFile] = useState<{ name: string; content: unknown } | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);

  useEffect(() => {
    setExportVersion(latest);
  }, [latest]);

  const importDraft = useMutation({
    mutationFn: (body: { templateKey: string } | { file: unknown }) => transferApi.importDraft(companyId, body),
    onSuccess: () => {
      setPendingTemplate(null);
      setFile(null);
      void queryClient.invalidateQueries({ queryKey: ['drafts', companyId] });
      void queryClient.invalidateQueries({ queryKey: ['custom-fields', companyId] });
    },
  });

  const exportFile = useMutation({
    mutationFn: () => transferApi.exportVersion(companyId, exportVersion),
    onSuccess: (content) => downloadJson(`config-v${exportVersion}.json`, content),
  });

  const chooseFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const chosen = event.target.files?.[0];
    event.target.value = '';
    setFile(null);
    setFileError(null);
    importDraft.reset();
    if (!chosen) return;
    try {
      setFile({ name: chosen.name, content: JSON.parse(await chosen.text()) });
    } catch {
      setFileError(`${chosen.name} is not a JSON file.`);
    }
  };

  const importError = importDraft.error ? apiErrorInfo(importDraft.error) : null;
  const importIssues = importError?.code === 'CONFIG_INVALID' ? (importError.details as ConfigIssue[]) : null;

  return (
    <section className="space-y-8">
      <p className="text-sm text-slate-600">
        Templates and files load into drafts only. Review them in{' '}
        <Link to={`/tenants/${companyId}/publish`} className="underline">
          Preview &amp; publish
        </Link>{' '}
        before they go live.
      </p>

      {importDraft.isSuccess && <ImportResult result={importDraft.data} companyId={companyId} />}
      {importIssues && <IssueList title="Nothing was loaded. Fix these first:" issues={importIssues} />}
      {importError && !importIssues && (
        <p role="alert" className="text-sm text-red-700">
          {importError.message}
        </p>
      )}

      <div className="space-y-3">
        <h2 className="text-lg font-semibold">Industry templates</h2>
        <p className="text-sm text-slate-600">
          A template changes only the modules it names. Other modules and existing custom fields stay as they are.
        </p>
        {templates.isError && (
          <p role="alert" className="text-sm text-red-700">
            {errorMessage(templates.error)}
          </p>
        )}
        <ul className="grid gap-3 md:grid-cols-3">
          {templates.data?.map((template) => {
            const modules = Object.entries(template.modules);
            const turnedOff = modules.filter(([, mod]) => !mod.enabled).map(([key]) => key);
            return (
              <li key={template.key} className="space-y-2 rounded-xl border border-slate-200 bg-white p-4">
                <h3 className="font-medium">{template.label}</h3>
                <p className="text-sm text-slate-600">{template.description}</p>
                <p className="text-xs text-slate-500">
                  Sets {modules.length} modules. Turns off: {turnedOff.join(', ') || 'none'}.
                </p>
                {pendingTemplate === template.key ? (
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={importDraft.isPending}
                      onClick={() => importDraft.mutate({ templateKey: template.key })}
                      className="rounded-md bg-slate-900 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-50"
                    >
                      Confirm: load {template.label}
                    </button>
                    <button type="button" onClick={() => setPendingTemplate(null)} className={BUTTON}>
                      Cancel
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      importDraft.reset();
                      setPendingTemplate(template.key);
                    }}
                    className={BUTTON}
                  >
                    Load into drafts
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      </div>

      <div className="space-y-3">
        <h2 className="text-lg font-semibold">Import a file</h2>
        <p className="text-sm text-slate-600">
          A file replaces this company's company-wide drafts. Custom fields not in the file are archived, and their
          stored values are kept. Shop overrides stay as they are.
        </p>
        <label className="block text-sm font-medium">
          Config file
          <input type="file" accept="application/json,.json" onChange={chooseFile} className="mt-1 block text-sm font-normal" />
        </label>
        {fileError && (
          <p role="alert" className="text-sm text-red-700">
            {fileError}
          </p>
        )}
        {file && (
          <button
            type="button"
            disabled={importDraft.isPending}
            onClick={() => importDraft.mutate({ file: file.content })}
            className="rounded-md bg-slate-900 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-50"
          >
            Replace drafts with {file.name}
          </button>
        )}
      </div>

      <div className="space-y-3">
        <h2 className="text-lg font-semibold">Export a published version</h2>
        <p className="text-sm text-slate-600">
          The file holds module settings and custom fields, with no company data. It leaves out shop overrides, workflows
          and policies.
        </p>
        {latest === 0 ? (
          <p className="text-sm text-slate-600">Nothing has been published yet.</p>
        ) : (
          <div className="flex flex-wrap items-end gap-3">
            <label className="text-sm font-medium">
              Version
              <Select
                value={exportVersion}
                onChange={(event) => setExportVersion(Number(event.target.value))}
                className="ml-2 rounded-md border border-slate-300 px-2 py-1 text-sm font-normal"
              >
                {versions.data?.map((version) => (
                  <option key={version.id} value={version.version}>
                    v{version.version}
                  </option>
                ))}
              </Select>
            </label>
            <button type="button" disabled={exportFile.isPending} onClick={() => exportFile.mutate()} className={BUTTON}>
              Download
            </button>
          </div>
        )}
        {exportFile.isError && (
          <p role="alert" className="text-sm text-red-700">
            {errorMessage(exportFile.error)}
          </p>
        )}
      </div>
    </section>
  );
}
