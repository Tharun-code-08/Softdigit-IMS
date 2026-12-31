import { BadRequestException } from '@nestjs/common';
import { partyEmail, partyPhone } from '../../../common/utils/casual-parties';
import { BUILTIN_QUESTIONS, type CrmSetup } from '../setup/crm-setup.schema';

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MONEY = /^\d{1,13}(\.\d{1,2})?$/;

/** Only http and https: the screens make a link of it. */
const isWebAddress = (value: string) => /^https?:\/\//i.test(value) && URL.canParse(value);

/** Answers to the setup's own questions and fields, checked by their type. An empty one clears it. */
export function cleanAnswers(setup: Pick<CrmSetup, 'questions' | 'fields'>, input: Record<string, unknown>): Record<string, string | number | boolean | null> {
  const clean: Record<string, string | number | boolean | null> = {};
  for (const [key, raw] of Object.entries(input)) {
    const field = setup.fields.find((one) => one.key === key);
    const question = setup.questions.find((one) => one.key === key && !(BUILTIN_QUESTIONS as readonly string[]).includes(key));
    const label = field?.label ?? question?.label;
    if (!label) throw new BadRequestException(`There is no field "${key.slice(0, 40)}"`);
    const wrong = (what: string) => new BadRequestException(`${label}: ${what}`);
    if (raw === null || raw === undefined || (typeof raw === 'string' && raw.trim() === '')) clean[key] = null;
    else if (field?.type === 'calculated') throw wrong('it is worked out and cannot be typed');
    else if (field?.type === 'person' || field?.type === 'product' || field?.type === 'file') {
      if (typeof raw !== 'string' || !ID.test(raw)) throw wrong('choose from the list');
      clean[key] = raw.toLowerCase();
    }
    else if (field?.type === 'number') {
      const value = Number(raw);
      if (typeof raw === 'boolean' || !Number.isFinite(value)) throw wrong('type a number');
      clean[key] = value;
    } else if (field?.type === 'money') {
      if (typeof raw === 'boolean' || !MONEY.test(String(raw).trim())) throw wrong('type an amount, with at most two decimals');
      clean[key] = Number(raw);
    } else if (field?.type === 'yes_no') {
      if (typeof raw !== 'boolean') throw wrong('choose yes or no');
      clean[key] = raw;
    } else {
      if (typeof raw !== 'string' || raw.length > 500) throw wrong('type up to 500 letters');
      const value = field?.type === 'phone' ? partyPhone(raw, label, true)! : field?.type === 'email' ? partyEmail(raw, label)! : raw.trim();
      if (field?.type === 'link' && !isWebAddress(value)) throw wrong('type a web address that starts with https://');
      if (field?.type === 'date' && (!DAY.test(value) || Number.isNaN(Date.parse(value)))) throw wrong('choose a date');
      if (field?.type === 'choice' && !field.choices.includes(value)) throw wrong('choose one of the list');
      clean[key] = value;
    }
  }
  return clean;
}
