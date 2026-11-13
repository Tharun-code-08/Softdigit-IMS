import { useRef, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Loader2, ShieldCheck, Upload } from '@/components/ui/icons';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { extensionErrorDetails, extensionsApi, parseManifestText, type ValidationReport } from '@/api/extensions';
import { useExtensionMutation, useValidateManifest } from '@/hooks/use-extensions';
import { getApiErrorMessage } from '@/lib/api-error';
import { ExtensionValidationReport, ManifestIssueTable } from './ExtensionValidationReport';

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Set to upgrade an installed extension instead of installing a new one. */
  upgradeOf?: { extensionId: string; name: string; version: string | null } | null;
};

const MAX_FILE_BYTES = 256 * 1024;

/**
 * Validate → review → confirm. Nothing is installed until the preview is valid and
 * the admin confirms; the server validates again inside the install itself.
 */
export function InstallExtensionDialog({ open, onOpenChange, upgradeOf }: Props) {
  const [text, setText] = useState('');
  const [parseError, setParseError] = useState<string | null>(null);
  const [report, setReport] = useState<ValidationReport | null>(null);
  const [submitError, setSubmitError] = useState<ReturnType<typeof extensionErrorDetails>>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const validate = useValidateManifest();
  const commit = useExtensionMutation((manifest: unknown) =>
    upgradeOf ? extensionsApi.upgrade(upgradeOf.extensionId, manifest) : extensionsApi.install(manifest),
  );

  const reset = () => {
    setText('');
    setParseError(null);
    setReport(null);
    setSubmitError(null);
  };
  const close = (next: boolean) => {
    if (!next) reset();
    onOpenChange(next);
  };

  const onTextChange = (value: string) => {
    setText(value);
    // Any edit invalidates the preview: what is confirmed must be what was validated.
    setReport(null);
    setSubmitError(null);
    setParseError(null);
  };

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > MAX_FILE_BYTES) {
      setParseError('A manifest may be at most 256 KB');
      return;
    }
    onTextChange(await file.text());
  };

  const runValidation = async () => {
    const parsed = parseManifestText(text);
    if (parsed.error !== null) {
      setParseError(parsed.error);
      return;
    }
    try {
      const result = await validate.mutateAsync(parsed.manifest);
      if (upgradeOf && result.extensionId && result.extensionId !== upgradeOf.extensionId) {
        setParseError(`This manifest is "${result.extensionId}", not "${upgradeOf.extensionId}"`);
        return;
      }
      setReport(result);
    } catch (err) {
      toast.error(getApiErrorMessage(err, 'Could not validate the manifest'));
    }
  };

  const confirm = async () => {
    const parsed = parseManifestText(text);
    if (parsed.error !== null) return;
    try {
      const result = await commit.mutateAsync(parsed.manifest);
      toast.success(upgradeOf ? `${result.name} upgraded to ${result.version}` : `${result.name} installed. Enable it to make it available.`);
      close(false);
    } catch (err) {
      const details = extensionErrorDetails(err);
      if (details) setSubmitError(details);
      else toast.error(getApiErrorMessage(err, upgradeOf ? 'The upgrade failed' : 'The installation failed'));
    }
  };

  const canConfirm = Boolean(report?.valid) && (upgradeOf ? report?.operation === 'upgrade' : report?.operation === 'install');

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="max-h-[90vh] max-w-3xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{upgradeOf ? `Upgrade ${upgradeOf.name}` : 'Install extension'}</DialogTitle>
          <DialogDescription>
            {upgradeOf
              ? `Version ${upgradeOf.version} stays active unless the new manifest validates and installs completely.`
              : 'Extensions are JSON manifests that add screens, fields, menus and workflows. They cannot run code or grant permissions beyond your roles.'}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <Label htmlFor="extension-manifest">Manifest (JSON)</Label>
            <Button type="button" size="sm" variant="outline" onClick={() => fileInput.current?.click()}>
              <Upload className="mr-1 h-4 w-4" aria-hidden />
              Upload file
            </Button>
            <input
              ref={fileInput}
              type="file"
              accept="application/json,.json"
              className="hidden"
              aria-label="Upload manifest file"
              onChange={(e) => {
                void onFile(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
          </div>
          <Textarea
            id="extension-manifest"
            value={text}
            onChange={(e) => onTextChange(e.target.value)}
            rows={12}
            spellCheck={false}
            className="font-mono text-xs"
            placeholder='{ "manifestSchemaVersion": 1, "id": "…", … }'
            aria-invalid={Boolean(parseError) || undefined}
            aria-describedby={parseError ? 'extension-manifest-error' : undefined}
          />
          {parseError && (
            <p id="extension-manifest-error" role="alert" className="text-sm text-destructive">
              {parseError}
            </p>
          )}
        </div>

        {report && <ExtensionValidationReport report={report} />}
        {report && report.valid && report.operation === 'upgrade' && !upgradeOf && (
          <p role="alert" className="text-sm text-amber-700 dark:text-amber-300">
            {report.extensionId} is already installed. Use Upgrade on the extension instead.
          </p>
        )}
        {submitError && (
          <div className="space-y-2">
            <p className="text-sm font-medium text-destructive">{submitError.message}</p>
            <ManifestIssueTable issues={submitError.errors} />
          </div>
        )}

        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={() => close(false)}>
            Cancel
          </Button>
          <Button variant="outline" onClick={runValidation} disabled={!text.trim() || validate.isPending}>
            {validate.isPending ? <Loader2 className="mr-1 h-4 w-4 animate-spin" aria-hidden /> : <ShieldCheck className="mr-1 h-4 w-4" aria-hidden />}
            Validate
          </Button>
          <Button onClick={confirm} disabled={!canConfirm || commit.isPending}>
            {commit.isPending && <Loader2 className="mr-1 h-4 w-4 animate-spin" aria-hidden />}
            {upgradeOf ? `Upgrade to ${report?.version ?? '…'}` : 'Confirm installation'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
