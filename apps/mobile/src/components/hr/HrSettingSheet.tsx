import { useState } from 'react';
import { HrContactSheet } from '@/components/hr/HrContactSheet';
import { HrChoiceField, HrDateField, HrReasonField, HrTextField } from '@/components/hr/HrFields';
import { HrFormSheet } from '@/components/hr/HrForm';
import { HrMonthChoice } from '@/components/hr/HrPayFields';
import { HrSheetText } from '@/components/hr/HrSheet';
import { SelectField } from '@/components/SelectField';
import { showToast } from '@/components/Toast';
import type { HrSender } from '@/hooks/use-hr-answers';
import { useHrForm } from '@/hooks/use-hr-form';
import { companyToday } from '@/lib/hr/clock';
import { lastOpenDay as oneYearAfter } from '@/lib/hr/job-text';
import { firstMonths } from '@/lib/hr/pay-setup-text';
import { STILL_SENDING } from '@/lib/hr/save-problem';
import { SETTING_FORMS, settingChange, settingStart, setSettingRequest, valueField, type SettingForm, type SettingValues } from '@/lib/hr/setting-forms';
import { SETTINGS } from '@/lib/hr/settings-text';
import type { HrSetting } from '@/lib/hr/settings-types';

type Props = { setting: HrSetting; sender: HrSender; onClose: () => void };

/** Another value for a setting, with a reason. What is asked for stands in lib/hr/setting-forms. */
export function HrSettingSheet(props: Props) {
  if (props.setting.key === 'HR_CONTACT') return <HrContactSheet {...props} />;
  const form = SETTING_FORMS[props.setting.key];
  return form ? <Window {...props} asks={form} /> : null;
}

function Window({ setting: openedWith, asks, sender, onClose }: Props & { asks: SettingForm }) {
  // Without "Reload", as on the website: another value of somebody else has to be seen first.
  const [setting] = useState(openedWith);
  const today = companyToday();
  const field = valueField(asks);
  const form = useHrForm<SettingValues>({
    start: settingStart(asks, setting.now, today),
    isTakenOnce: true,
    // What always starts today has no field for the day.
    fields: asks.kind === 'LIST' || asks.kind === 'TODAY' ? [field, 'reason'] : [field, 'from', 'reason'],
    names: { value: field },
  });
  const { values, problem } = form;
  const { title } = SETTINGS[setting.key];
  const note = asks.kind === 'MONTH' ? asks.note?.(values.chosen) : asks.kind === 'TODAY' ? asks.note(values.chosen, String(setting.now.value ?? '')) : null;

  async function save() {
    const { change, wrong } = settingChange(asks, setting.now, values, today);
    const isSaved = await form.submit(wrong, async () => {
      const sent = await sender.send<unknown>([setting.key], setSettingRequest(setting, change, values.reason.trim()));
      if (!sent) return STILL_SENDING;
    });
    if (!isSaved) return;
    showToast('Setting saved');
    onClose();
  }

  return (
    <HrFormSheet title={title} subtitle={`Now: ${setting.now.text}`} form={form} label="Save" onSave={() => void save()} onClose={onClose}>
      {asks.kind === 'CHOICES' || asks.kind === 'TODAY' || (asks.kind === 'MONTH' && !asks.isList) ? <HrChoiceField label={asks.label} choices={asks.choices} {...form.field('chosen')} /> : null}
      {asks.kind === 'LIST' ? (
        <>
          <SelectField label={asks.label} placeholder="Choose one" options={asks.options(today)} {...form.field('chosen')} />
          <HrSheetText tone="warning">{asks.warning}</HrSheetText>
        </>
      ) : null}
      {asks.kind === 'NUMBERS' ? asks.fields.map(({ name, label }, index) => (
        <HrTextField
          key={name}
          label={label}
          keyboardType="number-pad"
          autoComplete="off"
          value={values.numbers[name] ?? ''}
          onChange={(typed) => form.set({ numbers: { ...values.numbers, [name]: typed } })}
          // It is about all of them together.
          error={index === asks.fields.length - 1 ? problem.fields.numbers : undefined}
        />
      )) : null}
      {asks.kind === 'MONTH' && asks.isList ? <SelectField label={asks.label} placeholder="Choose a day" options={asks.choices.map(({ value, title: label }) => ({ value, label }))} hint={asks.hint} {...form.field('chosen')} /> : null}
      {asks.kind === 'MONTH' ? <HrMonthChoice label="From the salary of" value={values.from.slice(0, 7)} months={firstMonths(today)} onChange={(month) => form.set({ from: `${month}-01` })} error={problem.fields.from} /> : null}
      {note ? <HrSheetText tone="info">{note}</HrSheetText> : null}
      {asks.kind === 'CHOICES' || asks.kind === 'NUMBERS' ? <HrDateField label="From" hint={asks.fromHint} min={today} max={oneYearAfter(today)} {...form.field('from')} /> : null}
      <HrReasonField hint="It stands in the change history." {...form.field('reason')} />
    </HrFormSheet>
  );
}
