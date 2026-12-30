/** The words of a company's own WhatsApp message: written with {{name}}, kept at Meta with numbers. */
const VARIABLE = /\{\{\s*([^{}]{1,40}?)\s*\}\}/g;

export type TemplateText = { body: string; variables: string[] };

/** Turns "Hello {{name}}, on {{date}}" into "Hello {{1}}, on {{2}}". Says why Meta would refuse it. */
export function readTemplateText(written: string): TemplateText | { problem: string } {
  const variables: string[] = [];
  const body = written.trim().replace(VARIABLE, (_all, label: string) => {
    let at = variables.indexOf(label);
    if (at < 0) at = variables.push(label) - 1;
    return `{{${at + 1}}}`;
  });
  if (variables.length > 10) return { problem: 'Use at most 10 blanks' };
  if (/^\{\{\d+\}\}|\{\{\d+\}\}$/.test(body)) return { problem: 'Do not start or end with a blank: WhatsApp refuses that' };
  if (/\{\{\d+\}\}\s*\{\{\d+\}\}/.test(body)) return { problem: 'Put words between two blanks' };
  if (/[{}]/.test(body.replace(/\{\{\d+\}\}/g, ''))) return { problem: 'Write a blank as {{name}}' };
  return { body, variables };
}

/** The message as the person will read it. */
export const filled = (body: string, values: string[]): string => body.replace(/\{\{(\d+)\}\}/g, (_all, n: string) => values[Number(n) - 1] ?? '');

/** The name Meta keeps it under: from the title, with a few random signs so that a new wording is a new template. */
export function metaName(title: string, suffix: string): string {
  const plain = title.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 60);
  return `${plain || 'message'}_${suffix}`;
}
