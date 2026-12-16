/**
 * Starting values for a form's fields, without the red "Enter …" on fields left empty.
 *
 * Each field is written with `init-value: ${data.init_x}`, and the message fills `init_x`. WhatsApp marks a required field whose
 * starting value is an empty string as already wrong the moment the form opens (seen on the published forms 2026-12-16, and in
 * Meta's preview: a required field with no starting value at all stays clean). A starting value cannot be left out per message
 * when it is written on the field, so at Meta the fields sit in a `Form` whose `init-values` is one object from the data
 * (`${data.init_values}`), and a message puts in that object only the values it has.
 *
 * The forms' JSON stays written with `init-value` on each field (that is what says which data key fills which field):
 * `withFormInit` turns it into the `Form` version when it is published, and `formInitData` turns a message's data to match.
 */

type Json = Record<string, unknown>;

/** The data key that holds the starting values at Meta. */
export const INIT_VALUES = 'init_values';

const INIT_REF = /^\$\{data\.([A-Za-z0-9_]+)\}$/;
const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
/** Text above the fields stays outside the Form. */
const LEADING_TEXT = new Set(['TextHeading', 'TextSubheading', 'TextBody', 'TextCaption']);

/** Which data key starts which field on a screen, read from the fields' `init-value: ${data.<key>}`. */
export function initFields(screen: Json): Array<{ field: string; key: string }> {
  const layout = isObject(screen.layout) ? screen.layout : {};
  const children = Array.isArray(layout.children) ? layout.children.filter(isObject) : [];
  return children.flatMap((c) => {
    const ref = typeof c['init-value'] === 'string' ? INIT_REF.exec(c['init-value']) : null;
    return ref && typeof c.name === 'string' ? [{ field: c.name, key: ref[1]! }] : [];
  });
}

/** The form's JSON as it is published: on each screen with starting values, the fields in a Form fed by `${data.init_values}`. */
export function withFormInit<T>(json: T): T {
  const copy = JSON.parse(JSON.stringify(json)) as Json;
  const screens = Array.isArray(copy.screens) ? copy.screens.filter(isObject) : [];
  for (const screen of screens) {
    const fields = initFields(screen);
    if (fields.length === 0) continue;
    const layout = screen.layout as Json;
    const children = (layout.children as Json[]).map((c) => {
      if (typeof c['init-value'] !== 'string' || !INIT_REF.test(c['init-value'])) return c;
      const { ['init-value']: _dropped, ...rest } = c;
      return rest;
    });
    const lead = children.findIndex((c) => !LEADING_TEXT.has(String(c.type)));
    const head = lead === -1 ? children : children.slice(0, lead);
    const body = lead === -1 ? [] : children.slice(lead);
    layout.children = [...head, { type: 'Form', name: 'form', 'init-values': `\${data.${INIT_VALUES}}`, children: body }];

    const data = isObject(screen.data) ? screen.data : {};
    const example: Record<string, string> = {};
    for (const { field, key } of fields) {
      const declared = data[key];
      const value = isObject(declared) ? declared.__example__ : undefined;
      if (typeof value === 'string' && value.trim() !== '') example[field] = value;
      delete data[key];
    }
    data[INIT_VALUES] = {
      type: 'object',
      properties: Object.fromEntries(fields.map(({ field }) => [field, { type: 'string' }])),
      __example__: example,
    };
    screen.data = data;
  }
  return copy as T;
}

/**
 * A message's data for the published form: the starting values move into `init_values`, and an empty one is left out so the
 * field opens clean. Data for a screen without starting values comes back unchanged.
 */
export function formInitData(json: unknown, screenId: string, data: Record<string, unknown>): Record<string, unknown> {
  const screens = isObject(json) && Array.isArray(json.screens) ? json.screens.filter(isObject) : [];
  const screen = screens.find((s) => s.id === screenId);
  const fields = screen ? initFields(screen) : [];
  if (fields.length === 0) return data;
  const rest = { ...data };
  const values: Record<string, string> = {};
  for (const { field, key } of fields) {
    const value = rest[key];
    delete rest[key];
    if (typeof value === 'number' && Number.isFinite(value)) values[field] = String(value);
    else if (typeof value === 'string' && value.trim() !== '') values[field] = value;
  }
  return { ...rest, [INIT_VALUES]: values };
}
