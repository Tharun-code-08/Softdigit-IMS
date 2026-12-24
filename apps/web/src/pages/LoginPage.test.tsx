import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useEffect } from 'react';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { LoginPage } from './LoginPage';
import { api } from '@/api/client';
import { initializeSessionFromAuthResponse } from '@/lib/session';
import { useAuthStore } from '@/store/authStore';

vi.mock('@/api/client', () => ({ api: { post: vi.fn() } }));
vi.mock('@/lib/session', () => ({ initializeSessionFromAuthResponse: vi.fn() }));
// Google is the primary way in; its own behaviour is covered in GoogleSignIn.test.tsx.
const { googleProps } = vi.hoisted(() => ({ googleProps: vi.fn() }));
// The mock reports Google as configured, so the email and password form stays one click away.
vi.mock('@/components/auth/GoogleSignIn', () => ({ GoogleSignIn: (props: Record<string, unknown>) => { googleProps(props); const report = props.onAvailability as ((available: boolean) => void) | undefined; // eslint-disable-next-line react-hooks/exhaustive-deps -- report once on mount, like the real component
  useEffect(() => { report?.(true); }, []); return <div>Google sign-in</div>; } }));
afterEach(cleanup);
beforeEach(() => {
  vi.clearAllMocks();
  useAuthStore.setState({ user: { id:'owner', email:'owner@example.test', name:'Owner', role:'OWNER', shopId:null, permissions:[] } });
  vi.mocked(initializeSessionFromAuthResponse).mockResolvedValue(undefined as never);
});
function render_(path = '/login', mode: 'signin' | 'signup' = 'signin') {
  const client = new QueryClient({ defaultOptions: { queries: { retry:false } } });
  render(<QueryClientProvider client={client}><MemoryRouter initialEntries={[{ pathname:path.split('?')[0], search: path.includes('?') ? `?${path.split('?')[1]}` : '', state:{ from:'/products' } }]}><Routes><Route path="/login" element={<LoginPage />} /><Route path="/signup" element={<LoginPage mode={mode} />} /><Route path="/products" element={<p>Workspace ready</p>} /></Routes></MemoryRouter></QueryClientProvider>);
  return userEvent.setup();
}
function setup() { return render_(); }
async function fill(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name:'Use email and password instead' }));
  await user.type(screen.getByLabelText('Email'), 'owner@example.test');
  await user.type(screen.getByLabelText('Password'), 'test-password-123');
}
describe('enterprise login integration', () => {
  it('explains a suspended workspace when sent here for that reason', async () => {
    useAuthStore.setState({ accessToken: null, user: null });
    render_('/login?reason=workspace-suspended');
    expect(await screen.findByRole('alert')).toHaveTextContent('This workspace has been suspended. Contact SoftDigit support.');
    expect(screen.queryByText(/session has expired/)).not.toBeInTheDocument();
  });
  it('says that somebody has joined when the invitation page sends them here', () => {
    render_('/login?reason=joined');
    expect(screen.getByText('You have joined the company. Sign in to go on.')).toBeInTheDocument();
  });

  it('someone already signed in goes straight to the app instead of the sign-in form', async () => {
    useAuthStore.setState({ accessToken: 'token', initialized: true, user: { id:'owner', email:'owner@example.test', name:'Owner', role:'OWNER', shopId:null, permissions:[], onboardingStage:'DONE' } as never });
    setup();
    expect(await screen.findByText('Workspace ready')).toBeInTheDocument();
    useAuthStore.setState({ accessToken: null });
  });

  it('puts Google first and keeps email and password one click away', async () => {
    const user = setup();
    expect(screen.getByText('Google sign-in')).toBeInTheDocument();
    expect(googleProps).toHaveBeenCalledWith(expect.objectContaining({ mode:'signin', start:{ purpose:'login' } }));
    expect(screen.queryByLabelText('Email')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name:'Use email and password instead' }));
    expect(screen.getByLabelText('Email')).toBeInTheDocument();
  });
  it('sign-up is Google only (no forms) and passes the pricing preselection', () => {
    render_('/signup?plan=plus&billing=yearly', 'signup');
    expect(screen.getByRole('heading', { name:'Create your workspace' })).toBeInTheDocument();
    expect(googleProps).toHaveBeenCalledWith(expect.objectContaining({ mode:'signup', start:{ purpose:'signup', plan:'plus', billing:'yearly' } }));
    expect(screen.queryByRole('button', { name:'Use email and password instead' })).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Password')).not.toBeInTheDocument();
  });
  it('opens the email and password form straight away when Google is not configured', async () => {
    setup();
    const { onAvailability } = googleProps.mock.calls[0][0] as { onAvailability: (available: boolean) => void };
    await waitFor(() => onAvailability(false));
    expect(await screen.findByLabelText('Email')).toBeInTheDocument();
    expect(screen.getByText('Sign in with your email and password.')).toBeInTheDocument();
  });
  it('a Google account with 2FA on continues with the authenticator step', async () => {
    setup();
    const { onMfa } = googleProps.mock.calls[0][0] as { onMfa: (c: unknown) => void };
    await waitFor(() => onMfa({ challengeToken:'g-challenge', email:'owner@example.test', expiresAt:new Date(Date.now()+60000).toISOString() }));
    expect(await screen.findByLabelText('Verification code digit 1 of 6')).toBeInTheDocument();
    expect(initializeSessionFromAuthResponse).not.toHaveBeenCalled();
  });
  it('validates required fields before calling the API', async () => {
    const user = setup();
    await user.click(screen.getByRole('button', { name:'Use email and password instead' }));
    await user.click(screen.getByRole('button', { name:'Sign in' }));
    expect(api.post).not.toHaveBeenCalled();
  });
  it('uses the existing login endpoint and returns to the requested page', async () => {
    vi.mocked(api.post).mockResolvedValue({ data:{ data:{ accessToken:'test-token', user:{ id:'owner' } } } });
    const user = setup(); await fill(user);
    await user.click(screen.getByRole('button', { name:'Sign in' }));
    await screen.findByText('Workspace ready');
    expect(api.post).toHaveBeenCalledWith('/auth/login', { email:'owner@example.test', password:'test-password-123' });
    expect(initializeSessionFromAuthResponse).toHaveBeenCalledTimes(1);
  });
  it('shows invalid credentials without creating a session', async () => {
    vi.mocked(api.post).mockRejectedValue({ response:{ status:401, data:{ message:'Invalid credentials' } } });
    const user = setup(); await fill(user);
    await user.click(screen.getByRole('button', { name:'Sign in' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Invalid credentials');
    expect(initializeSessionFromAuthResponse).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name:'Sign in' })).toBeEnabled();
  });
  it.each(['the password', 'the two-step code'])('leads somebody in no workspace to their invitation, after %s', async (step) => {
    if (step === 'the two-step code') vi.mocked(api.post).mockResolvedValueOnce({ data:{ data:{ mfaRequired:true, challengeToken:'challenge', email:'owner@example.test', expiresAt:new Date(Date.now()+60000).toISOString(), allowRememberDevice:false } } });
    vi.mocked(api.post).mockRejectedValueOnce({ response:{ status:403, data:{ error:{ code:'NO_WORKSPACE', message:'You are not a member of any workspace any more.' } } } });
    const user = setup(); await fill(user);
    await user.click(screen.getByRole('button', { name:'Sign in' }));
    if (step === 'the two-step code') {
      await user.click(await screen.findByLabelText('Verification code digit 1 of 6')); await user.paste('123456');
      await user.click(screen.getByRole('button', { name:'Verify and sign in' }));
    }
    expect(await screen.findByRole('alert')).toHaveTextContent('If you have an invitation, open it from your email and join there with your password.');
  });
  it('waits for MFA verification before issuing the frontend session', async () => {
    vi.mocked(api.post).mockResolvedValueOnce({ data:{ data:{ mfaRequired:true, challengeToken:'challenge', email:'owner@example.test', expiresAt:new Date(Date.now()+60000).toISOString(), availableMethods:['TOTP'], allowRememberDevice:false } } }).mockResolvedValueOnce({ data:{ data:{ accessToken:'test-token', user:{ id:'owner' } } } });
    const user = setup(); await fill(user);
    await user.click(screen.getByRole('button', { name:'Sign in' }));
    const code = await screen.findByLabelText('Verification code digit 1 of 6');
    expect(initializeSessionFromAuthResponse).not.toHaveBeenCalled();
    await user.click(code); await user.paste('123456');
    await user.click(screen.getByRole('button', { name:'Verify and sign in' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/auth/mfa/login/verify', expect.objectContaining({ challengeToken:'challenge', code:'123456', method:'totp' })));
    await screen.findByText('Workspace ready');
  });
  it('mobile-code accounts: says where the code went, resends on WhatsApp, then signs in', async () => {
    vi.mocked(api.post)
      .mockResolvedValueOnce({ data:{ data:{ mfaRequired:true, method:'sms', challengeToken:'challenge', email:'owner@example.test', expiresAt:new Date(Date.now()+60000).toISOString(), availableMethods:['sms','whatsapp','backup_code'], phone:'+91••••••3210', codeSent:true, channel:'sms', sendError:null, allowRememberDevice:false } } })
      .mockResolvedValueOnce({ data:{ data:{ channel:'whatsapp', phone:'+91••••••3210' } } })
      .mockResolvedValueOnce({ data:{ data:{ accessToken:'test-token', user:{ id:'owner' } } } });
    const user = setup(); await fill(user);
    await user.click(screen.getByRole('button', { name:'Sign in' }));
    expect(await screen.findByText('Enter the code we sent to your mobile.')).toBeInTheDocument();
    expect(screen.getByText('We sent a 6-digit code by text message to +91••••••3210.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name:/Resend in \d+s/ })).toBeDisabled();
    await user.click(screen.getByRole('button', { name:'Send on WhatsApp instead' }));
    expect(api.post).toHaveBeenCalledWith('/auth/mfa/login/send', { challengeToken:'challenge', channel:'whatsapp' });
    expect(await screen.findByText('We sent a new code on WhatsApp to +91••••••3210.')).toBeInTheDocument();
    await user.click(screen.getByLabelText('Verification code digit 1 of 6')); await user.paste('123456');
    await user.click(screen.getByRole('button', { name:'Verify and sign in' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/auth/mfa/login/verify', expect.objectContaining({ challengeToken:'challenge', code:'123456' })));
    await screen.findByText('Workspace ready');
  });

  it('mobile-code accounts with an authenticator app: "Use another method" leads to the app (MFA)', async () => {
    vi.mocked(api.post)
      .mockResolvedValueOnce({ data:{ data:{ mfaRequired:true, method:'sms', challengeToken:'challenge', email:'owner@example.test', expiresAt:new Date(Date.now()+60000).toISOString(), availableMethods:['sms','whatsapp','totp','backup_code'], phone:'+91••••••3210', codeSent:true, channel:'sms', sendError:null, allowRememberDevice:false } } })
      .mockResolvedValueOnce({ data:{ data:{ accessToken:'test-token', user:{ id:'owner' } } } });
    const user = setup(); await fill(user);
    await user.click(screen.getByRole('button', { name:'Sign in' }));
    expect(await screen.findByText('Enter the code we sent to your mobile.')).toBeInTheDocument();
    // The mobile code is the main way; the app is one step away.
    expect(screen.queryByRole('button', { name:'Use a backup code instead' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name:'Use another method' }));
    expect(screen.getByRole('button', { name:/Backup code/ })).toBeInTheDocument();
    // While choosing there is no code to submit.
    expect(screen.queryByRole('button', { name:'Verify and sign in' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name:/Authenticator app \(MFA\)/ }));
    expect(screen.getByText('Enter the code from your authenticator app.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name:'Resend code' })).not.toBeInTheDocument();
    await user.click(screen.getByLabelText('Verification code digit 1 of 6')); await user.paste('654321');
    await user.click(screen.getByRole('button', { name:'Verify and sign in' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/auth/mfa/login/verify', expect.objectContaining({ challengeToken:'challenge', code:'654321', method:'totp' })));
    await screen.findByText('Workspace ready');
  });

  it('mobile-code accounts with an app: the code from the mobile says it is a mobile code, and the app can go back to it', async () => {
    vi.mocked(api.post)
      .mockResolvedValueOnce({ data:{ data:{ mfaRequired:true, method:'sms', challengeToken:'challenge', email:'owner@example.test', expiresAt:new Date(Date.now()+60000).toISOString(), availableMethods:['sms','totp','backup_code'], phone:'+91••••••3210', codeSent:true, channel:'sms', sendError:null, allowRememberDevice:false } } })
      .mockResolvedValueOnce({ data:{ data:{ accessToken:'test-token', user:{ id:'owner' } } } });
    const user = setup(); await fill(user);
    await user.click(screen.getByRole('button', { name:'Sign in' }));
    await user.click(await screen.findByRole('button', { name:'Use another method' }));
    await user.click(screen.getByRole('button', { name:/Authenticator app \(MFA\)/ }));
    await user.click(screen.getByRole('button', { name:'Use the code from my mobile' }));
    expect(screen.getByText('Enter the code we sent to your mobile.')).toBeInTheDocument();
    await user.click(screen.getByLabelText('Verification code digit 1 of 6')); await user.paste('123456');
    await user.click(screen.getByRole('button', { name:'Verify and sign in' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/auth/mfa/login/verify', expect.objectContaining({ code:'123456', method:'sms' })));
  });

  it('mobile-code accounts with an app can still use a backup code from "Use another method"', async () => {
    vi.mocked(api.post)
      .mockResolvedValueOnce({ data:{ data:{ mfaRequired:true, method:'sms', challengeToken:'challenge', email:'owner@example.test', expiresAt:new Date(Date.now()+60000).toISOString(), availableMethods:['sms','totp','backup_code'], phone:'+91••••••3210', codeSent:true, channel:'sms', sendError:null, allowRememberDevice:false } } })
      .mockResolvedValueOnce({ data:{ data:{ accessToken:'test-token', user:{ id:'owner' } } } });
    const user = setup(); await fill(user);
    await user.click(screen.getByRole('button', { name:'Sign in' }));
    await user.click(await screen.findByRole('button', { name:'Use another method' }));
    await user.click(screen.getByRole('button', { name:/Backup code/ }));
    await user.type(screen.getByLabelText('Backup code'), 'abcd-efgh');
    await user.click(screen.getByRole('button', { name:'Verify and sign in' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/auth/mfa/login/verify', expect.objectContaining({ backupCode:'ABCD-EFGH', code:undefined })));
  });

  it('mobile-code accounts without an app go straight to the backup code link', async () => {
    vi.mocked(api.post).mockResolvedValueOnce({ data:{ data:{ mfaRequired:true, method:'sms', challengeToken:'challenge', email:'owner@example.test', expiresAt:new Date(Date.now()+60000).toISOString(), availableMethods:['sms','backup_code'], phone:'+91••••••3210', codeSent:true, channel:'sms', sendError:null } } });
    const user = setup(); await fill(user);
    await user.click(screen.getByRole('button', { name:'Sign in' }));
    expect(await screen.findByRole('button', { name:'Use a backup code instead' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name:'Use another method' })).not.toBeInTheDocument();
  });

  it('mobile-code accounts: shows why the first code did not go out', async () => {
    vi.mocked(api.post).mockResolvedValueOnce({ data:{ data:{ mfaRequired:true, method:'sms', challengeToken:'challenge', email:'owner@example.test', expiresAt:new Date(Date.now()+60000).toISOString(), availableMethods:['sms','backup_code'], phone:'+91••••••3210', codeSent:false, channel:null, sendError:'Please wait 40 seconds before requesting another code.' } } });
    const user = setup(); await fill(user);
    await user.click(screen.getByRole('button', { name:'Sign in' }));
    expect(await screen.findByText('Please wait 40 seconds before requesting another code.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name:'Resend code' })).toBeEnabled();
    expect(screen.queryByRole('button', { name:'Send on WhatsApp instead' })).not.toBeInTheDocument();
  });
});
