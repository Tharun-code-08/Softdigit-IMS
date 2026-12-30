import { answerKeys, keyFromName, MOST, qualifiedInWords, removedAt, replacedAt } from '@/lib/crm-setup-editing';
import { AddByName, InWords, RemoveButton, Row, Rows, Switch, type EditorProps } from './parts';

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
    </>
  );
}
