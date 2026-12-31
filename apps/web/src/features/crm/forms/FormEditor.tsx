import { useState, type FormEvent, type ReactNode } from 'react';
import { toast } from 'sonner';
import { ChoiceSelect } from '@/components/shared/choice-select';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { getApiErrorMessage } from '@/lib/api-error';
import type { FormContent, LeadForm, LeadForms } from '../types';
import { useSaveForm } from './hooks';

const LANGUAGES = [['en', 'English'], ['ta', 'Tamil'], ['hi', 'Hindi'], ['te', 'Telugu'], ['kn', 'Kannada'], ['ml', 'Malayalam'], ['mr', 'Marathi'], ['bn', 'Bengali'], ['gu', 'Gujarati']].map(([value, label]) => ({ value, label }));
const CHANNELS = [{ value: 'WHATSAPP', label: 'WhatsApp' }, { value: 'PHONE', label: 'Phone' }, { value: 'EMAIL', label: 'Email' }, { value: 'SMS', label: 'SMS' }];
const PURPOSES = [{ value: 'PROMOTION', label: 'Offers' }, { value: 'SERVICE', label: 'About their enquiry' }];
const LABELS: FormContent['labels'] = { name: 'Your name', phone: 'Phone number', email: 'Email', city: 'City', message: 'What do you need?', files: 'Photos or a PDF (optional)' };
const LABEL_OF: Record<keyof FormContent['labels'], string> = { name: 'Name box', phone: 'Phone box', email: 'Email box', city: 'City box', message: 'Message box', files: 'Files box' };

type Question = { label: string; choices: string; required: boolean; showIf?: { question: number; is: string } };
type Tick = FormContent['ticks'][number];
type Content = Omit<FormContent, 'questions'> & { questions: Question[] };

const BLANK: Content = { language: 'en', title: '', intro: '', button: 'Send', thanks: 'Thank you. We will be in touch soon.', labels: LABELS, askEmail: true, askCity: false, askMessage: true, askFiles: false, questions: [], ticks: [] };

/** The next channel and purpose without a tick, with words to start from. */
function nextTick(ticks: Tick[]): Tick | null {
  for (const purpose of PURPOSES) {
    for (const channel of CHANNELS) {
      if (ticks.some((one) => one.channel === channel.value && one.purpose === purpose.value)) continue;
      const text = purpose.value === 'PROMOTION' ? `You may send me offers by ${channel.label}` : `You may contact me about my enquiry by ${channel.label}`;
      return { channel: channel.value as Tick['channel'], purpose: purpose.value as Tick['purpose'], text };
    }
  }
  return null;
}

const choicesOf = (question: Question) => question.choices.split(',').map((choice) => choice.trim()).filter(Boolean);
/** The answers a question can depend on: those of the questions above it that are always asked. */
const answersAbove = (questions: Question[], at: number) =>
  questions.slice(0, at).flatMap((one, i) => (one.label.trim() && !one.showIf ? choicesOf(one).map((is, nth) => ({ value: `${i}:${nth}`, question: i, is, label: `Only after "${is}" (${one.label})` })) : []));

/** Empty rows are left out, so a condition is pointed at where its question ends up. One on an answer that is gone is dropped. */
function sentQuestions(questions: Question[]) {
  const kept = questions.map((one, at) => ({ one, at })).filter(({ one }) => one.label.trim());
  return kept.map(({ one, at }) => {
    const on = one.showIf && answersAbove(questions, at).find((answer) => answer.question === one.showIf!.question && answer.is === one.showIf!.is);
    return { ...one, choices: choicesOf(one), showIf: on ? { question: kept.findIndex((each) => each.at === on.question), is: on.is } : undefined };
  });
}

/** As the server takes it: rows and words left empty are dropped, so that its own words stand there. */
const asSent = (content: Content): object => ({
  ...content,
  button: content.button.trim() || undefined,
  thanks: content.thanks.trim() || undefined,
  labels: Object.fromEntries(Object.entries(content.labels).filter(([, words]) => words.trim())),
  questions: sentQuestions(content.questions),
  ticks: content.ticks.filter((one) => one.text.trim()),
});

const Field = ({ label, children }: { label: string; children: ReactNode }) => (
  <label className="block text-sm font-medium">
    <span className="mb-1 block">{label}</span>
    {children}
  </label>
);

const Check = ({ label, checked, onChange, disabled }: { label: string; checked: boolean; onChange: (checked: boolean) => void; disabled?: boolean }) => (
  <label className="flex items-center gap-2 text-sm">
    <input type="checkbox" className="h-4 w-4" checked={checked} disabled={disabled} onChange={(event) => onChange(event.target.checked)} />
    {label}
  </label>
);

function WhenAsked({ questions, at, onChange }: { questions: Question[]; at: number; onChange: (showIf: Question['showIf']) => void }) {
  const answers = answersAbove(questions, at);
  const { showIf } = questions[at];
  // A question others depend on is always asked.
  if (answers.length === 0 || questions.some((one) => one.showIf?.question === at)) return null;
  const chosen = answers.find((one) => one.question === showIf?.question && one.is === showIf.is);
  return (
    <ChoiceSelect
      aria-label={`When question ${at + 1} is asked`}
      value={chosen?.value ?? 'always'}
      onValueChange={(value) => {
        const next = answers.find((one) => one.value === value);
        onChange(next && { question: next.question, is: next.is });
      }}
      options={[{ value: 'always', label: 'Always asked' }, ...answers]}
    />
  );
}

type Props = { data: LeadForms; shops: { id: string; name: string }[]; form: LeadForm | null; onClose: () => void };

export function FormEditor({ data, shops, form, onClose }: Props) {
  return (
    <Sheet open onOpenChange={(open) => { if (!open) onClose(); }}>
      <SheetContent side="right" className="w-full overflow-y-auto sm:max-w-md">
        <SheetHeader className="mb-4">
          <SheetTitle>{form ? 'Change the form' : 'New form'}</SheetTitle>
          <SheetDescription>Write every word as the visitor should read it, in the language of the form.</SheetDescription>
        </SheetHeader>
        <Fields data={data} shops={shops} form={form} onClose={onClose} />
      </SheetContent>
    </Sheet>
  );
}

function Fields({ data, shops, form, onClose }: Props) {
  const save = useSaveForm();
  const [name, setName] = useState(form?.name ?? '');
  const [shopId, setShopId] = useState(form?.shopId ?? shops[0]?.id ?? '');
  const [sourceKey, setSourceKey] = useState(form?.sourceKey ?? (data.sources.some((one) => one.key === 'website') ? 'website' : data.sources[0]?.key ?? ''));
  const [campaign, setCampaign] = useState(form?.campaign ?? '');
  const [active, setActive] = useState(form?.active ?? false);
  const [content, setContent] = useState<Content>(() => (form ? { ...form.content, questions: form.content.questions.map((one) => ({ ...one, choices: one.choices.join(', ') })) } : BLANK));
  const set = (changes: Partial<Content>) => setContent((now) => ({ ...now, ...changes }));
  const setQuestion = (at: number, changes: Partial<Question>) => set({ questions: content.questions.map((one, i) => (i === at ? { ...one, ...changes } : one)) });
  const setTick = (at: number, changes: Partial<Tick>) => set({ ticks: content.ticks.map((one, i) => (i === at ? { ...one, ...changes } : one)) });
  const added = nextTick(content.ticks);
  const removeQuestion = (at: number) =>
    set({ questions: content.questions.filter((_, i) => i !== at).map((one) => (!one.showIf || one.showIf.question < at ? one : { ...one, showIf: one.showIf.question === at ? undefined : { ...one.showIf, question: one.showIf.question - 1 } })) });
  const send = (event: FormEvent) => {
    event.preventDefault();
    save.mutate({ id: form?.id, name: name.trim(), shopId, sourceKey, campaign: campaign.trim(), active, content: asSent(content) }, {
      onSuccess: () => { toast.success('Saved'); onClose(); },
      onError: (error) => toast.error(getApiErrorMessage(error, 'Could not save the form')),
    });
  };
  return (
    <form className="space-y-3" onSubmit={send}>
      <Field label="Name, for your own list"><Input maxLength={80} value={name} placeholder="Website enquiry" onChange={(event) => setName(event.target.value)} /></Field>
      {shops.length > 1 ? <Field label="Shop that gets the leads"><ChoiceSelect value={shopId} onValueChange={setShopId} options={shops.map((one) => ({ value: one.id, label: one.name }))} /></Field> : null}
      <Field label="Lead source"><ChoiceSelect value={sourceKey} onValueChange={setSourceKey} options={data.sources.map((one) => ({ value: one.key, label: one.name }))} /></Field>
      <Field label="Campaign (optional)"><Input maxLength={120} value={campaign} onChange={(event) => setCampaign(event.target.value)} /></Field>
      <div className="flex items-center justify-between gap-2 text-sm">
        <span className="font-medium">The form is open</span>
        <Switch aria-label="The form is open" checked={active} disabled={!data.protection && !active} onCheckedChange={setActive} />
      </div>

      <Field label="Heading"><Input maxLength={120} value={content.title} placeholder="Tell us what you need" onChange={(event) => set({ title: event.target.value })} /></Field>
      <Field label="Line under the heading"><Textarea rows={2} maxLength={600} value={content.intro} onChange={(event) => set({ intro: event.target.value })} /></Field>
      <Field label="Language"><ChoiceSelect value={content.language} onValueChange={(language) => set({ language })} options={LANGUAGES} /></Field>
      <Check label="Ask for the email" checked={content.askEmail} onChange={(askEmail) => set({ askEmail })} />
      <Check label="Ask for the city" checked={content.askCity} onChange={(askCity) => set({ askCity })} />
      <Check label="Ask what they need" checked={content.askMessage} onChange={(askMessage) => set({ askMessage })} />
      <Check label="Take photos or a PDF" checked={content.askFiles} disabled={!data.files && !content.askFiles} onChange={(askFiles) => set({ askFiles })} />
      {!data.files ? <p className="text-xs text-muted-foreground">Files need the virus scanner, which is not set up on this server.</p> : null}

      <p className="text-sm font-semibold">Your own questions</p>
      {content.questions.map((question, at) => (
        <div key={at} className="space-y-2 rounded-xl border border-border p-4">
          <Input aria-label={`Question ${at + 1}`} maxLength={120} value={question.label} placeholder="Question" onChange={(event) => setQuestion(at, { label: event.target.value })} />
          <Input aria-label={`Answers to choose from, question ${at + 1}`} value={question.choices} placeholder="Answers to choose from, with commas (or leave empty)" onChange={(event) => setQuestion(at, { choices: event.target.value })} />
          <WhenAsked questions={content.questions} at={at} onChange={(showIf) => setQuestion(at, { showIf })} />
          <div className="flex items-center justify-between gap-2">
            <Check label="Must be answered" checked={question.required} onChange={(required) => setQuestion(at, { required })} />
            <Button type="button" size="sm" variant="ghost" onClick={() => removeQuestion(at)}>Remove</Button>
          </div>
        </div>
      ))}
      {content.questions.length < 10 ? <Button type="button" size="sm" variant="outline" onClick={() => set({ questions: [...content.questions, { label: '', choices: '', required: false }] })}>Add a question</Button> : null}

      <p className="text-sm font-semibold">Permission ticks</p>
      <p className="text-xs text-muted-foreground">Never ticked beforehand. What somebody ticks is kept with these exact words.</p>
      {content.ticks.map((one, at) => (
        <div key={at} className="space-y-2 rounded-xl border border-border p-4">
          <div className="flex flex-wrap gap-2">
            <ChoiceSelect aria-label={`Channel of tick ${at + 1}`} value={one.channel} onValueChange={(channel) => setTick(at, { channel: channel as Tick['channel'] })} options={CHANNELS} />
            <ChoiceSelect aria-label={`Purpose of tick ${at + 1}`} value={one.purpose} onValueChange={(purpose) => setTick(at, { purpose: purpose as Tick['purpose'] })} options={PURPOSES} />
          </div>
          <Input aria-label={`Words of tick ${at + 1}`} maxLength={300} value={one.text} onChange={(event) => setTick(at, { text: event.target.value })} />
          <Button type="button" size="sm" variant="ghost" onClick={() => set({ ticks: content.ticks.filter((_, i) => i !== at) })}>Remove</Button>
        </div>
      ))}
      {added && content.ticks.length < 6 ? <Button type="button" size="sm" variant="outline" onClick={() => set({ ticks: [...content.ticks, added] })}>Add a tick</Button> : null}

      <details className="text-sm">
        <summary className="cursor-pointer font-medium">Words on the form</summary>
        <div className="mt-2 space-y-2">
          <Field label="Send button"><Input maxLength={40} value={content.button} onChange={(event) => set({ button: event.target.value })} /></Field>
          <Field label="Thank-you text"><Textarea rows={2} maxLength={600} value={content.thanks} onChange={(event) => set({ thanks: event.target.value })} /></Field>
          {(Object.keys(LABEL_OF) as (keyof FormContent['labels'])[]).map((key) => (
            <Field key={key} label={LABEL_OF[key]}><Input maxLength={key === 'files' ? 120 : 60} value={content.labels[key]} onChange={(event) => set({ labels: { ...content.labels, [key]: event.target.value } })} /></Field>
          ))}
        </div>
      </details>

      <Button type="submit" loading={save.isPending} disabled={!name.trim() || !content.title.trim() || !shopId || !sourceKey}>Save</Button>
    </form>
  );
}
