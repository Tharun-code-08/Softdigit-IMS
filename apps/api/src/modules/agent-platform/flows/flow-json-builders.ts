/** One choice in a dropdown: the id comes back in the answer, the title is what the person reads (30 characters at most). */
export type FlowOption = { id: string; title: string; description?: string };

/** Data-schema pieces for a screen's `data` (JSON Schema, with the `__example__` Meta requires). */
export const optionList = (example: FlowOption[]) => ({ type: 'array', items: { type: 'object', properties: { id: { type: 'string' }, title: { type: 'string' } } }, __example__: example });
export const text = (example: string) => ({ type: 'string', __example__: example });
export const flag = (example: boolean) => ({ type: 'boolean', __example__: example });

/** A text or number input whose starting value comes from the screen's data (`${data.<init>}`). */
export const textInput = (label: string, name: string, init: string, extra: Record<string, unknown> = {}) => ({
  type: 'TextInput',
  label,
  name,
  'init-value': `\${data.${init}}`,
  ...extra,
});

/** A multi-line text box (600 characters unless `max-length` says less) with its starting text from the screen's data. */
export const textArea = (label: string, name: string, init: string, extra: Record<string, unknown> = {}) => ({
  type: 'TextArea',
  label,
  name,
  'init-value': `\${data.${init}}`,
  ...extra,
});

/** A dropdown over a list in the screen's data, with a starting value from the data. */
export const dropdown = (label: string, name: string, source: string, init: string, extra: Record<string, unknown> = {}) => ({
  type: 'Dropdown',
  label,
  name,
  'data-source': `\${data.${source}}`,
  'init-value': `\${data.${init}}`,
  ...extra,
});

/** The footer that finishes the form and sends every field back by name (`${form.<field>}`). */
export const completeFooter = (label: string, fields: readonly string[]) => ({
  type: 'Footer',
  label,
  'on-click-action': { name: 'complete', payload: Object.fromEntries(fields.map((field) => [field, `\${form.${field}}`])) },
});

/** A date chosen on a calendar, starting from a value in the screen's data ("YYYY-MM-DD"). */
export const datePicker = (label: string, name: string, init: string, extra: Record<string, unknown> = {}) => ({
  type: 'DatePicker',
  label,
  name,
  'init-value': `\${data.${init}}`,
  ...extra,
});

/** A short single choice over a list in the screen's data (1 to 20 options). */
export const radioGroup = (label: string, name: string, source: string, init: string, extra: Record<string, unknown> = {}) => ({
  type: 'RadioButtonsGroup',
  label,
  name,
  'data-source': `\${data.${source}}`,
  'init-value': `\${data.${init}}`,
  ...extra,
});

/** A line of text taken from the screen's data, for what the server works out (a summary, totals). */
export const dataText = (key: string) => ({ type: 'TextBody', text: `\${data.${key}}` });

/** The footer that sends the screen's fields to the endpoint (data_exchange) and waits for the next screen. `fixed` values are sent as they are. */
export const dataExchangeFooter = (label: string, fields: readonly string[], fixed: Record<string, string> = {}) => ({
  type: 'Footer',
  label,
  'on-click-action': { name: 'data_exchange', payload: { ...fixed, ...Object.fromEntries(fields.map((field) => [field, `\${form.${field}}`])) } },
});
