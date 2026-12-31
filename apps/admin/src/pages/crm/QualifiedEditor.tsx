import { answerKeys, keyFromName, MOST, qualifiedInWords, removedAt, replacedAt } from '@/lib/crm-setup-editing';
import { AddByName, inputClass, InWords, RemoveButton, Row, Rows, Switch, type EditorProps } from './parts';

export function QualifiedEditor({ setup, live, change }: EditorProps) {
  const { questions } = setup;
  return (
    <>
      <Rows>
        {questions.map((question, i) => {
          const now = live.questions.find((one) => one.key === question.key);
          const always = question.key === 'need';
          return (
            <Row key={question.key} title={question.label} note={always ? 'Always needed' : now?.needed !== question.needed ? 'Changed in this draft' : undefined}>
              {!now && <RemoveButton name={question.label} onClick={() => change('questions', removedAt(questions, i))} />}
              <Switch on={question.needed} label={question.label} locked={always} onChange={(needed) => change('questions', replacedAt(questions, i, { ...question, needed }))} />
            </Row>
          );
        })}
      </Rows>
      <AddByName
        label="New question"
        button="Add a question of this shop"
        existing={questions.map((one) => one.label)}
        full={questions.length >= MOST.questions}
        onAdd={(label) => change('questions', [...questions, { key: keyFromName(label, answerKeys(setup), 'question'), label, needed: true }])}
      />
      <InWords>{qualifiedInWords(questions)}</InWords>
      {setup.features.aiChat && (
        <>
          <h3 className="mt-5 text-sm font-semibold text-slate-900">How does the AI ask each one?</h3>
          <p className="mt-1 text-xs text-slate-500">Left empty, it asks in plain words of its own. It may also put your question differently.</p>
          {questions.map((question, i) =>
            question.needed ? (
              <label key={question.key} className="mt-3 block text-sm font-medium text-slate-900">
                {question.label}
                <input aria-label={`How the AI asks: ${question.label}`} className={`${inputClass} mt-1 block w-full`} maxLength={200} value={question.ask ?? ''} onChange={(event) => change('questions', replacedAt(questions, i, { ...question, ask: event.target.value || undefined }))} />
              </label>
            ) : null,
          )}
        </>
      )}
    </>
  );
}
