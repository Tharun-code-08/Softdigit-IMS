import { useState } from 'react';
import { router, type Href } from 'expo-router';
import { confirmAction } from '@/components/ConfirmSheet';
import { FormSection } from '@/components/FormSection';
import { TextField } from '@/components/kit/Fields';
import { FormPage } from '@/components/kit/FormPage';
import { RefusalText } from '@/components/RefusalText';
import { Button, Muted } from '@/components/ui';
import { askToLeave, useLeaveGuard } from '@/hooks/use-leave-guard';
import { useTyped } from '@/hooks/use-typed';
import { passwordChangeProblems, PASSWORD_HELP } from '@/lib/auth/invite-rules';
import { describeError, type Refusal } from '@/lib/errors';
import { leaveQuestion } from '@/lib/kit/leave-rules';
import { marksOf } from '@/lib/kit/marks';
import { changePassword } from '@/lib/session';
import { useAuthStore } from '@/store/authStore';

const EMPTY = { current: '', next: '', again: '' };
const NAMES = { currentPassword: 'current', newPassword: 'next' };

/**
 * Settings › Security › Password. Changing it asks "Confirm it's you" first and then signs every device out, this phone too. An account
 * made with Google has no password: it sets one with a code by email. Nothing that is typed here is ever kept on the phone, so this is
 * no form of hooks/use-create-form.
 */
export default function PasswordScreen() {
  const email = useAuthStore((s) => s.user?.email ?? '');
  const form = useTyped(() => EMPTY);
  const [refusal, setRefusal] = useState<Refusal | null>(null);
  const [isSending, setSending] = useState(false);
  const question = leaveQuestion({ isTyped: form.isChanged, stage: isSending ? 'sending' : 'open', keepsDraft: false, keepsSent: false });
  const letGo = useLeaveGuard(question, () => askToLeave(question, () => undefined));

  async function submit() {
    setRefusal(null);
    const wrong = passwordChangeProblems(form.values);
    if (Object.keys(wrong).length > 0) return form.mark(wrong);
    const isSure = await confirmAction({
      title: 'Change your password?',
      message: 'Every device is signed out, this phone too. Then you sign in with the new password.',
      confirmLabel: 'Change password',
      icon: 'key-outline',
    });
    if (!isSure) return;
    setSending(true);
    try {
      const { current, next } = form.values;
      await changePassword(current, next);
      letGo();
      router.replace('/' as Href);
    } catch (error) {
      const why = describeError(error, 'That did not work. Check your current password.');
      setRefusal(why);
      form.mark(marksOf(why.fields, { names: NAMES, fields: Object.keys(EMPTY) }).marks);
    } finally {
      setSending(false);
    }
  }

  const field = (name: keyof typeof EMPTY) => ({ ...form.field(name), disabled: isSending, secureToggle: true });
  return (
    <FormPage
      form={form}
      foot={
        <>
          <RefusalText refusal={refusal} />
          <Button label="Change password" loading={isSending} onPress={() => void submit()} />
        </>
      }
    >
      <TextField testID="password-current" label="Current password" {...field('current')} autoComplete="password" textContentType="password" />
      <TextField testID="password-new" label="New password" hint={PASSWORD_HELP} {...field('next')} autoComplete="new-password" textContentType="newPassword" />
      <TextField testID="password-again" label="New password again" {...field('again')} autoComplete="new-password" textContentType="newPassword" />
      {/* The code goes by email: an account made with a number has none to send it to. */}
      {email ? (
        <FormSection title="No password yet?">
          <Muted>{`If you made your account with Google or your number, set a password with a code sent to ${email}.`}</Muted>
          <Button label="Set a password by email" variant="secondary" disabled={isSending} onPress={() => router.push({ pathname: '/(auth)/forgot-password', params: { email } } as never)} />
        </FormSection>
      ) : null}
    </FormPage>
  );
}
