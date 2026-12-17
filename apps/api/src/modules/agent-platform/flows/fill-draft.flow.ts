import { FLOW_JSON_VERSION } from './add-product.flow';
import { flag, optionList, text, type FlowOption } from './flow-json-builders';

/**
 * "Missing details": one form for every draft that cannot be approved yet (from a photo, a typed list or another form). It shows only
 * what is missing: a Flow screen is fixed when it is published, so the screen has a set of slots (numbers, names, choices) and each is
 * shown, labelled and made required only when the draft needs it. Meta's component reference (read 2026-12-17) documents `visible`,
 * `required`, `label` and `helper-text` of a TextInput as dynamic, and `visible`, `required` and `data-source` of a Dropdown; a
 * Dropdown's label is not dynamic, so each choice is introduced by a TextBody whose text is.
 */
export const FILL_DRAFT_FLOW = 'fill_draft';
export const FILL_DRAFT_SCREEN = 'FILL_DRAFT';

/** How many of each kind of slot the screen has. A draft needing more is filled in rounds. */
export const FIGURE_SLOTS = 10;
export const TEXT_SLOTS = 3;
export const CHOICE_SLOTS = 6;

export const figureSlot = (i: number) => `f${i}`;
export const textSlot = (i: number) => `t${i}`;
export const choiceSlot = (i: number) => `c${i}`;

const range = (n: number) => Array.from({ length: n }, (_, i) => i + 1);

/** Every field the form sends back, by name. Hidden slots come back empty and are ignored. */
export const FILL_DRAFT_FIELDS: readonly string[] = [...range(CHOICE_SLOTS).map(choiceSlot), ...range(TEXT_SLOTS).map(textSlot), ...range(FIGURE_SLOTS).map(figureSlot)];

/** A hidden dropdown still needs a list to point at. */
export const NO_OPTIONS: FlowOption[] = [{ id: 'none', title: '—' }];

export type FillDraftData = { intro: string } & Record<string, string | boolean | FlowOption[]>;

function declareData(): Record<string, unknown> {
  const data: Record<string, unknown> = { intro: text('2 details are missing from task #12. Fill them in and save.') };
  for (const i of range(CHOICE_SLOTS)) {
    data[`c${i}_text`] = text('Line 2: “Rce 5kg” is not in your products.');
    data[`c${i}_options`] = optionList([{ id: 'p7', title: 'Rice 5kg' }, { id: '__remove__', title: 'Leave it out' }]);
    data[`c${i}_show`] = flag(i === 1);
    data[`c${i}_init`] = text('');
  }
  for (const i of range(TEXT_SLOTS)) {
    data[`t${i}_label`] = text('New customer name');
    data[`t${i}_help`] = text('Only if they are not in the list above');
    data[`t${i}_show`] = flag(false);
    data[`t${i}_init`] = text('');
  }
  for (const i of range(FIGURE_SLOTS)) {
    data[`f${i}_label`] = text('Line 1 quantity');
    data[`f${i}_help`] = text('Sugar 50kg: the quantity is missing');
    data[`f${i}_show`] = flag(i === 1);
    data[`f${i}_init`] = text('');
  }
  return data;
}

function layout(): unknown[] {
  const out: unknown[] = [
    { type: 'TextHeading', text: 'Missing details' },
    { type: 'TextBody', text: '${data.intro}' },
  ];
  for (const i of range(CHOICE_SLOTS)) {
    out.push({ type: 'TextBody', text: `\${data.c${i}_text}`, visible: `\${data.c${i}_show}` });
    out.push({ type: 'Dropdown', label: 'Choose', name: choiceSlot(i), 'data-source': `\${data.c${i}_options}`, 'init-value': `\${data.c${i}_init}`, required: `\${data.c${i}_show}`, visible: `\${data.c${i}_show}` });
  }
  for (const i of range(TEXT_SLOTS)) {
    out.push({ type: 'TextInput', label: `\${data.t${i}_label}`, name: textSlot(i), 'input-type': 'text', 'max-chars': '150', 'helper-text': `\${data.t${i}_help}`, 'init-value': `\${data.t${i}_init}`, required: `\${data.t${i}_show}`, visible: `\${data.t${i}_show}` });
  }
  for (const i of range(FIGURE_SLOTS)) {
    out.push({ type: 'TextInput', label: `\${data.f${i}_label}`, name: figureSlot(i), 'input-type': 'number', 'helper-text': `\${data.f${i}_help}`, 'init-value': `\${data.f${i}_init}`, required: `\${data.f${i}_show}`, visible: `\${data.f${i}_show}` });
  }
  out.push({ type: 'Footer', label: 'Save details', 'on-click-action': { name: 'complete', payload: Object.fromEntries(FILL_DRAFT_FIELDS.map((f) => [f, `\${form.${f}}`])) } });
  return out;
}

export const FILL_DRAFT_FLOW_JSON = {
  version: FLOW_JSON_VERSION,
  screens: [{ id: FILL_DRAFT_SCREEN, title: 'Missing details', terminal: true, success: true, data: declareData(), layout: { type: 'SingleColumnLayout', children: layout() } }],
};
