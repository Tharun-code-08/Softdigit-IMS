import { useState } from 'react';
import { HrReasonField } from '@/components/hr/HrFields';
import { HrFormSheet } from '@/components/hr/HrForm';
import { SelectField } from '@/components/SelectField';
import { StaleNotice } from '@/components/StaleNotice';
import { showToast } from '@/components/Toast';
import type { HrSender } from '@/hooks/use-hr-answers';
import { useHrForm } from '@/hooks/use-hr-form';
import { useHrContacts } from '@/hooks/use-hr-setup';
import { companyToday } from '@/lib/hr/clock';
import { COMPANY_TEXT, contactOptions, contactProblems, contactStart, contactValue, type ContactForm } from '@/lib/hr/company-settings';
import { STILL_SENDING } from '@/lib/hr/save-problem';
import { setSettingRequest } from '@/lib/hr/setting-forms';
import { SETTINGS } from '@/lib/hr/settings-text';
import type { HrSetting } from '@/lib/hr/settings-types';

/** Who stands for HR, from today on. The website's ContactDialog. */
export function HrContactSheet({ setting: openedWith, sender, onClose }: { setting: HrSetting; sender: HrSender; onClose: () => void }) {
  // As every setting without "Reload": what somebody else has chosen meanwhile has to be seen first.
  const [setting] = useState(openedWith);
  const contacts = useHrContacts();
  const form = useHrForm<ContactForm>({ start: contactStart(setting.now), isTakenOnce: true, names: { value: 'chosen' } });
  const { values } = form;

  const save = () =>
    form.submit(contactProblems(setting.now, values), async () => {
      if (!(await sender.send<unknown>([setting.key], setSettingRequest(setting, { value: contactValue(values), from: companyToday() }, values.reason.trim())))) return STILL_SENDING;
      showToast('Setting saved');
      onClose();
    });

  return (
    <HrFormSheet title={SETTINGS.HR_CONTACT.title} subtitle={`Now: ${setting.now.text}`} form={form} label="Save" disabled={!contacts.data} onSave={() => void save()} onClose={onClose}>
      {contacts.isError && !contacts.data ? <StaleNotice message="Could not load who can stand for HR." onRetry={() => void contacts.refetch()} /> : null}
      {/* Somebody who no longer fits is not in the list, so the field is empty then. */}
      <SelectField label="Who stands for HR" placeholder={contacts.data ? 'Choose a person' : 'Loading…'} hint={COMPANY_TEXT.contactHint} options={contactOptions(contacts.data ?? [])} disabled={!contacts.data} {...form.field('chosen')} />
      <HrReasonField hint="It stands in the change history." {...form.field('reason')} />
    </HrFormSheet>
  );
}
