import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { getApiErrorMessage } from '@/lib/api-error';
import { Panel } from '../components/bits';
import { saveFile, useSubmissions } from '../forms/hooks';
import { dayText } from '../when';

/** What was sent in from outside: shown as typed, because anybody can type anything. */
export function FromForm({ leadId }: { leadId: string }) {
  const sent = useSubmissions(leadId, true);
  if (!sent.data?.length) return null;
  return (
    <Panel title="Sent in from outside">
      <ul className="space-y-3 text-sm">
        {sent.data.map((one) => (
          <li key={one.id} className="min-w-0 wrap-anywhere">
            <p className="font-medium">{one.form} <span className="text-xs text-muted-foreground">{dayText(one.at)}</span></p>
            <p className="text-muted-foreground">{[one.name, one.phone, one.email, one.city].filter(Boolean).join(', ')}</p>
            {one.message ? <p className="whitespace-pre-wrap">{one.message}</p> : null}
            {one.answers.map((answer) => <p key={answer.question}>{answer.question}: {answer.answer}</p>)}
            {one.agreed.map((text) => <p key={text} className="text-muted-foreground">Ticked: {text}</p>)}
            {one.campaign ? <p className="text-muted-foreground">Campaign: {one.campaign}</p> : null}
            {one.filesLost ? <p className="text-destructive">{one.filesLost} {one.filesLost === 1 ? 'file' : 'files'} could not be kept. Ask for them again.</p> : null}
            {one.files.map((file) => (
              <Button key={file.id} type="button" size="sm" variant="outline" className="max-w-full" onClick={() => void saveFile(leadId, file).catch((error) => toast.error(getApiErrorMessage(error, 'Could not get the file')))}>
                <span className="truncate">Download {file.name}</span>
              </Button>
            ))}
          </li>
        ))}
      </ul>
    </Panel>
  );
}
