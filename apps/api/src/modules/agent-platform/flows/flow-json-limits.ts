/**
 * Checks Flow JSON against the limits in Meta's WhatsApp Flows documentation, before it is uploaded: it is cheaper to
 * fail a test than to find out from a publish error or on a phone. It checks what Meta documents as hard limits and the
 * references that would break at run time, not everything Meta's own validator checks (that runs on upload, and the
 * publish script prints its answer).
 *
 * From Meta's component guide: at most 50 components a screen; labels of TextInput and Dropdown 20 characters; helper
 * text 80; dropdown option titles 30 and at most 200 options without images; Footer label 35; headings 80.
 */
export const FLOW_LIMITS = { components: 50, label: 20, helperText: 80, optionTitle: 30, options: 200, footerLabel: 35, heading: 80 } as const;

/** Components whose answer is sent back under a `name`, so `${form.<name>}` can refer to them. */
const NAMED_FIELDS = new Set(['TextInput', 'TextArea', 'Dropdown', 'DatePicker', 'CalendarPicker', 'RadioButtonsGroup', 'CheckboxGroup', 'ChipsSelector', 'OptIn']);

export type FlowViolation = { path: string; message: string };

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);

/** A component's own children, wherever the component keeps them (a layout, a Form, an If's then and else). */
function childrenOf(component: Json): Json[] {
  const out: Json[] = [];
  for (const key of ['children', 'then', 'else']) {
    const value = component[key];
    if (Array.isArray(value)) out.push(...value.filter(isObject));
  }
  return out;
}

/** Every component below a list, depth first, with where it is. */
function components(list: Json[], path: string): Array<{ component: Json; path: string }> {
  return list.flatMap((component, index) => {
    const here = `${path}[${index}]`;
    return [{ component, path: here }, ...components(childrenOf(component), `${here}.children`)];
  });
}

const REFERENCE = /\$\{(data|form)\.([A-Za-z0-9_-]+)\}/g;

function references(value: unknown): Array<{ scope: 'data' | 'form'; name: string }> {
  return [...JSON.stringify(value).matchAll(REFERENCE)].map((m) => ({ scope: m[1] as 'data' | 'form', name: m[2]! }));
}

function checkOptions(options: unknown, path: string, out: FlowViolation[]): void {
  if (!Array.isArray(options)) return;
  if (options.length > FLOW_LIMITS.options) out.push({ path, message: `${options.length} options; a dropdown holds at most ${FLOW_LIMITS.options}` });
  if (options.length < 1) out.push({ path, message: 'a dropdown needs at least 1 option' });
  const ids = new Set<string>();
  options.forEach((option, index) => {
    if (!isObject(option)) return;
    const here = `${path}[${index}]`;
    const title = option.title;
    if (typeof title !== 'string' || !title.trim()) out.push({ path: here, message: 'an option needs a title' });
    else if (title.length > FLOW_LIMITS.optionTitle) out.push({ path: here, message: `title "${title}" is ${title.length} characters; at most ${FLOW_LIMITS.optionTitle}` });
    if (typeof option.id !== 'string' || !option.id) out.push({ path: here, message: 'an option needs an id' });
    else if (ids.has(option.id)) out.push({ path: here, message: `id "${option.id}" is used twice` });
    else ids.add(option.id);
  });
}

/** What breaks, or nothing: an empty list means the definition is within the documented limits. */
export function checkFlowJson(flow: unknown): FlowViolation[] {
  const out: FlowViolation[] = [];
  if (!isObject(flow)) return [{ path: '', message: 'the Flow JSON is not an object' }];
  if (typeof flow.version !== 'string') out.push({ path: 'version', message: 'version is required' });
  const screens = Array.isArray(flow.screens) ? flow.screens.filter(isObject) : [];
  if (screens.length === 0) out.push({ path: 'screens', message: 'at least one screen is required' });

  const ids = new Set<string>();
  screens.forEach((screen, s) => {
    const base = `screens[${s}]`;
    const id = String(screen.id ?? '');
    if (!id) out.push({ path: base, message: 'a screen needs an id' });
    if (id === 'SUCCESS') out.push({ path: base, message: 'SUCCESS is reserved and cannot be a screen id' });
    if (ids.has(id)) out.push({ path: base, message: `screen id ${id} is used twice` });
    ids.add(id);

    const data = isObject(screen.data) ? screen.data : {};
    const layout = isObject(screen.layout) ? screen.layout : {};
    const all = components(Array.isArray(layout.children) ? layout.children.filter(isObject) : [], `${base}.layout.children`);

    if (all.length > FLOW_LIMITS.components) out.push({ path: base, message: `${all.length} components; at most ${FLOW_LIMITS.components} a screen` });
    if (screen.terminal === true && !all.some((c) => c.component.type === 'Footer')) out.push({ path: base, message: 'a terminal screen needs a Footer' });
    if (all.filter((c) => c.component.type === 'Footer').length > 1) out.push({ path: base, message: 'a screen holds at most one Footer' });

    const names = new Set<string>();
    for (const { component, path } of all) {
      const type = String(component.type);
      const label = component.label;
      if ((type === 'TextInput' || type === 'TextArea' || type === 'Dropdown') && typeof label === 'string' && label.length > FLOW_LIMITS.label) out.push({ path, message: `label "${label}" is ${label.length} characters; at most ${FLOW_LIMITS.label}` });
      // WhatsApp adds "(Optional)" to every field that is not required, so a label that says it too reads "Brand (optional) (Optional)".
      if (component.required !== true && typeof label === 'string' && /\boptional\b/i.test(label)) out.push({ path, message: `label "${label}" says optional; WhatsApp adds "(Optional)" itself` });
      if (type === 'Footer' && typeof label === 'string' && label.length > FLOW_LIMITS.footerLabel) out.push({ path, message: `footer label is ${label.length} characters; at most ${FLOW_LIMITS.footerLabel}` });
      if ((type === 'TextHeading' || type === 'TextSubheading') && typeof component.text === 'string' && component.text.length > FLOW_LIMITS.heading) out.push({ path, message: `heading is ${component.text.length} characters; at most ${FLOW_LIMITS.heading}` });
      const helper = component['helper-text'];
      if (typeof helper === 'string' && helper.length > FLOW_LIMITS.helperText) out.push({ path, message: `helper text is ${helper.length} characters; at most ${FLOW_LIMITS.helperText}` });
      if (NAMED_FIELDS.has(type)) {
        const name = component.name;
        if (typeof name !== 'string' || !name) out.push({ path, message: `${type} needs a name` });
        else if (names.has(name)) out.push({ path, message: `field name "${name}" is used twice` });
        else names.add(name);
      }
      // Meta's validator refuses these as text ("Expected property 'max-chars' to be of type 'number'"); a ${data.x} reference is allowed.
      for (const key of ['min-chars', 'max-chars', 'max-length']) {
        const limit = component[key];
        if (limit !== undefined && typeof limit !== 'number' && !(typeof limit === 'string' && limit.startsWith('${'))) out.push({ path, message: `${key} must be a number` });
      }
      const source = component['data-source'];
      if (Array.isArray(source)) checkOptions(source, `${path}.data-source`, out);
    }

    // What the screen's own data says it will be given, with its examples within the limits.
    for (const [key, schema] of Object.entries(data)) {
      if (!isObject(schema)) continue;
      if (schema.__example__ === undefined) out.push({ path: `${base}.data.${key}`, message: '__example__ is required' });
      if (schema.type === 'array') checkOptions(schema.__example__, `${base}.data.${key}.__example__`, out);
    }

    // Every ${data.x} must be declared, and every ${form.x} must be a field of this screen.
    for (const { scope, name } of references(layout)) {
      if (scope === 'data' && !(name in data)) out.push({ path: base, message: `\${data.${name}} is used but not declared in the screen's data` });
      if (scope === 'form' && !names.has(name)) out.push({ path: base, message: `\${form.${name}} is used but there is no field named ${name}` });
    }
    // What choosing an option updates must be data the screen declares.
    for (const [key, schema] of Object.entries(data)) {
      const examples = isObject(schema) && Array.isArray(schema.__example__) ? schema.__example__ : [];
      for (const option of examples) {
        const action = isObject(option) ? option['on-select-action'] : undefined;
        const payload = isObject(action) && isObject(action.payload) ? action.payload : {};
        for (const updated of Object.keys(payload)) if (!(updated in data)) out.push({ path: `${base}.data.${key}`, message: `an option updates "${updated}", which the screen does not declare` });
      }
    }
  });
  return out;
}

/** Truncates a title to what a dropdown shows (the id keeps the full value). */
export function optionTitle(title: string): string {
  const t = title.trim();
  return t.length <= FLOW_LIMITS.optionTitle ? t : `${t.slice(0, FLOW_LIMITS.optionTitle - 1).trimEnd()}…`;
}
