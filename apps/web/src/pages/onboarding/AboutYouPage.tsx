import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AuthLayout } from '@/components/auth/AuthLayout';
import { Button } from '@/components/ui/button';
import { ChoiceChips } from '@/components/ui/choice-chips';
import { Input } from '@/components/ui/input';
import { api } from '@/api/client';
import { getApiErrorMessage } from '@/lib/api-error';
import { readAttribution } from '@/lib/attribution';
import { refreshCurrentUser } from '@/lib/session';
import { useAuthStore } from '@/store/authStore';

const JOB_ROLES = [
  { value: 'founder', label: 'Founder' }, { value: 'owner', label: 'Owner' }, { value: 'admin', label: 'Admin' },
  { value: 'manager', label: 'Manager' }, { value: 'accountant', label: 'Accountant' }, { value: 'employee', label: 'Employee' }, { value: 'other', label: 'Other' },
] as const;
const SIZES = [
  { value: '1-5', label: '1–5' }, { value: '6-20', label: '6–20' }, { value: '21-50', label: '21–50' }, { value: '51-200', label: '51–200' }, { value: '200+', label: '200+' },
] as const;
const SOURCES = [
  { value: 'google', label: 'Google search' }, { value: 'linkedin', label: 'LinkedIn' }, { value: 'youtube', label: 'YouTube' }, { value: 'referral', label: 'A friend or colleague' },
  { value: 'social', label: 'Social media' }, { value: 'advertisement', label: 'An ad' }, { value: 'other', label: 'Somewhere else' },
] as const;

type JobRole = (typeof JOB_ROLES)[number]['value'];
type Size = (typeof SIZES)[number]['value'];
type Source = (typeof SOURCES)[number]['value'];

/**
 * Optional "about you", right after Google sign-up: three questions on one screen, all
 * skippable. Marketing insight only; it never changes what the person can do.
 */
export function AboutYouPage() {
  const navigate = useNavigate();
  const user = useAuthStore((s) => s.user);
  const [jobRole, setJobRole] = useState<JobRole | null>(null);
  const [businessSize, setBusinessSize] = useState<Size | null>(null);
  const [source, setSource] = useState<Source | null>(null);
  const [sourceOther, setSourceOther] = useState('');
  const [busy, setBusy] = useState<'save' | 'skip' | null>(null);
  const [error, setError] = useState('');

  async function submit(skip: boolean) {
    setBusy(skip ? 'skip' : 'save'); setError('');
    try {
      await api.put('/welcome/profile', skip ? { skip: true, attribution: readAttribution() } : {
        jobRole: jobRole ?? undefined, businessSize: businessSize ?? undefined, source: source ?? undefined,
        sourceOther: source === 'other' ? sourceOther.trim() || undefined : undefined, attribution: readAttribution(),
      });
      await refreshCurrentUser();
      navigate('/welcome/plan', { replace: true });
    } catch (err) {
      setError(getApiErrorMessage(err, 'Could not save. Try again, or skip for now.'));
    } finally {
      setBusy(null);
    }
  }

  const firstName = user?.name?.split(/\s+/)[0];
  return <AuthLayout headline={'Almost there.\nTell us a little.'} description="Three quick questions help us tailor SoftdigitIMS. Every one is optional.">
    <div className="auth-form-heading">
      <span className="auth-eyebrow">ABOUT YOU · OPTIONAL</span>
      <h2>{firstName ? `Welcome, ${firstName}` : 'Welcome'}</h2>
      <p>Answer what you like, or skip straight to choosing a plan.</p>
    </div>
    <form className="space-y-6" onSubmit={(event) => { event.preventDefault(); void submit(false); }}>
      <ChoiceChips name="jobRole" label="What best describes you?" options={JOB_ROLES} value={jobRole} onChange={setJobRole} />
      <ChoiceChips name="businessSize" label="How many people work in your business?" options={SIZES} value={businessSize} onChange={setBusinessSize} />
      <ChoiceChips name="source" label="How did you find us?" options={SOURCES} value={source} onChange={setSource} />
      {source === 'other' && <div><label htmlFor="source-other" className="text-sm text-muted-foreground">Where did you hear about us?</label><Input id="source-other" maxLength={120} value={sourceOther} onChange={(event) => setSourceOther(event.target.value)} /></div>}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <div className="flex items-center justify-between gap-3 pt-2">
        <Button type="button" variant="ghost" disabled={busy !== null} loading={busy === 'skip'} onClick={() => void submit(true)}>Skip for now</Button>
        <Button type="submit" disabled={busy !== null} loading={busy === 'save'}>Continue</Button>
      </div>
    </form>
  </AuthLayout>;
}
export default AboutYouPage;
