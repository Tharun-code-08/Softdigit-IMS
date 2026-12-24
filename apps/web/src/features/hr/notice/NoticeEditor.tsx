import { useState } from 'react';
import { useSaveNoticeDraft, type NoticeText } from '@/hooks/use-hr-notice';
import { showActionSuccess } from '@/lib/action-feedback';
import { NO_PROBLEM, saveProblem } from '../roster/save-problem';
import { Banner, Button, Card, Note } from '../ui/basics';
import { TextArea, TextField } from '../ui/fields';
import { MOST_CHARACTERS, openPlaces } from './notice-text';
import { NoticePreview } from './NoticePreview';

const EMPTY: NoticeText = { text: '', textTamil: '', bankText: '', bankTextTamil: '', contactName: '', contactReach: '' };

/**
 * The draft. It can be saved unfinished; only publishing asks for everything. `version` is that of the draft that was
 * opened, null when there was none: the server refuses to write over a draft that somebody else saved in the meantime.
 */
export function NoticeEditor({ start, version: openedVersion, onClose }: { start: NoticeText | null; version: number | null; onClose: () => void }) {
  const save = useSaveNoticeDraft();
  const [version] = useState(openedVersion);
  const [form, setForm] = useState(() => ({ ...EMPTY, ...start }));
  const [problem, setProblem] = useState(NO_PROBLEM);
  const [preview, setPreview] = useState(false);
  const open = openPlaces(form.text, form.textTamil, form.bankText, form.bankTextTamil, form.contactName, form.contactReach);
  const field = (name: keyof NoticeText) => ({
    value: form[name] ?? '', error: problem.fields[name],
    onChange: (value: string) => { setForm((now) => ({ ...now, [name]: value })); setProblem(NO_PROBLEM); },
  });

  async function submit() {
    const tooLong = Object.fromEntries((['text', 'textTamil', 'bankText', 'bankTextTamil'] as const)
      .filter((name) => (form[name] ?? '').length > MOST_CHARACTERS).map((name) => [name, `Use at most ${MOST_CHARACTERS.toLocaleString('en-IN')} characters.`]));
    setProblem({ fields: tooLong, window: '' });
    if (Object.keys(tooLong).length) return;
    try {
      const { text, textTamil, bankText, bankTextTamil, contactName, contactReach } = form;
      await save.mutateAsync({ version, text, textTamil: textTamil?.trim() ? textTamil : null, bankText, bankTextTamil: bankTextTamil?.trim() ? bankTextTamil : null, contactName: contactName.trim(), contactReach: contactReach.trim() });
      showActionSuccess({ message: 'Draft saved' });
      onClose();
    } catch (err: unknown) {
      setProblem(saveProblem(err, Object.keys(EMPTY)));
    }
  }

  return (
    <form noValidate className="flex flex-col gap-5" onSubmit={(event) => { event.preventDefault(); void submit(); }}>
      <Note icon="info">A line that starts with # and a space is a heading. Write [[ ]] around what you still have to fill in: a text with such a place cannot be published.</Note>
      <Card className="p-5">
        <h2 className="hr-headline">The notice</h2>
        <div className="mt-4 grid gap-5 lg:grid-cols-2">
          <TextArea label="English" rows={18} {...field('text')} />
          <TextArea label="Tamil, if you want to offer it" lang="ta" rows={18} {...field('textTamil')} />
        </div>
      </Card>
      <Card className="p-5">
        <h2 className="hr-headline">Bank account</h2>
        <p className="hr-sub mt-0.5 text-hr-muted">Asked apart from the notice. When this text changes, everybody is asked for the yes again.</p>
        <div className="mt-4 grid gap-5 lg:grid-cols-2">
          <TextArea label="Bank text in English" rows={5} {...field('bankText')} />
          <TextArea label="Bank text in Tamil" lang="ta" rows={5} {...field('bankTextTamil')} />
        </div>
      </Card>
      <Card className="p-5">
        <h2 className="hr-headline">Questions and complaints</h2>
        <div className="mt-4 grid gap-5 lg:grid-cols-2">
          <TextField label="Name" autoComplete="off" maxLength={150} {...field('contactName')} />
          <TextField label="Phone or email" autoComplete="off" maxLength={150} {...field('contactReach')} />
        </div>
      </Card>
      {open.length > 0 && <Banner tone="warning" title="Still to fill in" message={open.join(', ')} />}
      {problem.window && <Banner tone="danger" title={problem.window} />}
      <div className="flex flex-wrap justify-end gap-3">
        <Button look="tertiary" onClick={() => setPreview(true)}>Preview</Button>
        <Button look="secondary" disabled={save.isPending} onClick={onClose}>Cancel</Button>
        <Button type="submit" busy={save.isPending && 'Saving'}>Save draft</Button>
      </div>
      {preview && <NoticePreview title="Preview" subtitle="As people read it on the phone" notice={form} onClose={() => setPreview(false)} />}
    </form>
  );
}
