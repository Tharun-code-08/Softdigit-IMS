import { useState } from 'react';
import { FilePicker } from '@/components/shared/file-picker';
import { Button } from '@/components/ui/button';
import { X } from '@/components/ui/icons';
import { Textarea } from '@/components/ui/textarea';
import { fileProblem, MAX_FILES, newKey, type CommentDraftValue } from '@/lib/comment-outbox';

export const fileSize = (bytes: number) =>
  bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;

/** A comment being written: its text and the files chosen for it. */
export function CommentDraft({
  value,
  onChange,
  disabled,
}: {
  value: CommentDraftValue;
  onChange: (value: CommentDraftValue) => void;
  disabled?: boolean;
}) {
  const [refused, setRefused] = useState<string[]>([]);
  // A changed draft is a new comment to the server, so an edit is never taken for a repeat of the earlier send.
  const change = (next: Partial<CommentDraftValue>) => onChange({ ...value, ...next, key: newKey() });

  const add = (chosen: File[]) => {
    const problems: string[] = [];
    const files = [...value.files];
    let tooMany = false;
    for (const file of chosen) {
      const problem = fileProblem(file);
      if (problem) problems.push(problem);
      else if (files.length >= MAX_FILES) tooMany = true;
      else files.push({ key: newKey(), file });
    }
    if (tooMany) problems.push(`A comment can have up to ${MAX_FILES} files.`);
    setRefused(problems);
    change({ files });
  };

  return (
    <fieldset disabled={disabled} className="m-0 min-w-0 space-y-2 border-0 p-0">
      <Textarea
        aria-label="Comment"
        placeholder="Write a comment"
        maxLength={2000}
        value={value.body}
        onChange={(event) => change({ body: event.target.value })}
      />
      {value.files.length > 0 && (
        <ul className="space-y-1">
          {value.files.map(({ key, file }) => (
            <li key={key} className="flex items-center gap-2 text-sm">
              <span className="min-w-0 break-all">{file.name}</span>
              <span className="shrink-0 text-muted-foreground">{fileSize(file.size)}</span>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                aria-label={`Remove ${file.name}`}
                onClick={() => change({ files: value.files.filter((row) => row.key !== key) })}
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </Button>
            </li>
          ))}
        </ul>
      )}
      <FilePicker
        label="Attach files"
        accept=""
        multiple
        chosen={value.files.length ? `${value.files.length} ${value.files.length === 1 ? 'file' : 'files'} chosen` : null}
        onFiles={add}
      />
      {refused.length > 0 && (
        <div role="alert" className="text-sm text-destructive">
          {refused.map((problem) => (
            <p key={problem}>{problem}</p>
          ))}
        </div>
      )}
    </fieldset>
  );
}
