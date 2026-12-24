import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import * as Dialog from '@radix-ui/react-dialog';
import { useSignOut } from '@/hooks/use-sign-out';
import { getDocumentTitlePageOverride, setDocumentTitlePageOverride } from '@/lib/document-title-override';
import { useHrDoor, type HrClosedState } from '@/lib/hr-door';
import { worksOnlyForHr } from '@/lib/roles';
import { useAuthStore } from '@/store/authStore';
import { Banner, Button, ButtonLink, Card, Note } from '../ui/basics';
import { BrandMark, HrIcon } from '../ui/icons';
import { CodeForm } from './CodeForm';
import { lockHr } from './hr-access';

/** Where the focus goes when the lock is gone and what had it before is gone too. */
export const PAGE_ID = 'hr-page';

type Screen = { title: string; text: string; steps?: string[]; settings?: true; signOut?: true };

const SCREENS: Record<Exclude<HrClosedState, 'LOCKED'>, Screen> = {
  SIGN_IN_AGAIN: {
    title: 'Sign in once more',
    text: 'Your two-step verification was changed after you signed in. Sign in again to open HR.',
    signOut: true,
  },
  TWO_STEP_REQUIRED: {
    title: 'HR needs two-step verification',
    text: 'HR holds salaries and bank details, so a password alone is not enough.',
    steps: [
      'If you signed in with Google or with a code, sign out and sign in with your email and password.',
      'In your account settings, turn on two-step verification.',
      'Sign out, sign in once more, and open HR.',
    ],
    settings: true,
    signOut: true,
  },
  OWN_PASSWORD_REQUIRED: {
    title: 'Choose your own password first',
    text: 'You can see salaries, so this login has to be yours alone. You do this once.',
    steps: [
      'Sign out.',
      'On the sign-in page choose “Forgot password?”. We send you an email to choose a new password.',
      'Sign in with your email and the new password.',
      'In your account settings, turn two-step verification on. If it is on already, turn it off and on again.',
      'Sign out, sign in once more, and open HR.',
    ],
    signOut: true,
  },
  NEW_TWO_STEP_REQUIRED: {
    title: 'Set up two-step verification again',
    text: 'You can see salaries, so two-step verification has to be set up by you, after you chose your own password. You do this once.',
    steps: [
      'If you signed in with Google or with a code, sign out and sign in with your email and password.',
      'In your account settings, turn two-step verification off, and then on again.',
      'Sign out, sign in once more, and open HR.',
    ],
    settings: true,
    signOut: true,
  },
  EMAIL_REQUIRED: {
    title: 'Your login has no email address',
    text: 'HR needs one. Ask the Owner to add your email address to your login, then open HR again.',
  },
  WEBSITE_ONLY: {
    title: 'HR works on the website',
    text: 'This sign-in is one of the phone app. Open the website in the browser and sign in there.',
  },
};

/**
 * In front of the HR pages while they are closed. It covers the whole window, also a window of the page that is open.
 * What is behind it stays where it is, out of sight, out of the browser's search and out of reach of the keyboard.
 */
export function LockScreen({ state }: { state: HrClosedState }) {
  const [before] = useState(() => document.activeElement);
  const hrAlone = useAuthStore((s) => worksOnlyForHr(s.user));

  function giveFocusBack(event: Event) {
    event.preventDefault();
    // The page that opens may have put it in its first field.
    if (document.activeElement && document.activeElement !== document.body) return;
    const target = before instanceof HTMLElement && before !== document.body && before.isConnected ? before : document.getElementById(PAGE_ID);
    target?.focus();
  }

  return (
    <Dialog.Root open>
      <Dialog.Portal>
        <Dialog.Content
          data-hr-door=""
          onEscapeKeyDown={(event) => event.preventDefault()}
          onInteractOutside={(event) => event.preventDefault()}
          onCloseAutoFocus={giveFocusBack}
          style={{ zIndex: 80 }}
          className="hr-root fixed inset-0 flex flex-col overflow-y-auto bg-hr-canvas outline-none"
        >
          <OutOfSight>
            <header className="flex h-16 shrink-0 items-center gap-2 border-b border-hr-line bg-hr-surface px-4 text-hr-accent sm:gap-4 lg:px-8">
              <BrandMark />
              <Link to={hrAlone ? '/settings' : '/dashboard'} className="hr-sub-strong ml-auto rounded text-hr-accent hover:underline">{hrAlone ? 'My profile' : 'All apps'}</Link>
              <SignOut look="secondary" size="small" />
            </header>
            <div className="mx-auto w-full max-w-[480px] px-4 py-5">
              <Card className="flex flex-col gap-4 p-5">
                {state === 'LOCKED' ? <Locked /> : <DoFirst screen={SCREENS[state]} />}
              </Card>
            </div>
          </OutOfSight>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function OutOfSight({ children }: { children: ReactNode }) {
  const screen = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const behind = [...document.body.children].filter((element): element is HTMLElement => element instanceof HTMLElement && !element.contains(screen.current));
    const were = behind.map((element) => element.style.visibility);
    behind.forEach((element) => { element.style.visibility = 'hidden'; });
    return () => behind.forEach((element, index) => { element.style.visibility = were[index]; });
  }, []);
  // The name of a person may be the title of the tab.
  useEffect(() => {
    const title = getDocumentTitlePageOverride();
    setDocumentTitlePageOverride('Locked');
    // Somebody who left HR from here is on another page, and the old title goes with the old one.
    return () => setDocumentTitlePageOverride(document.getElementById(PAGE_ID) ? title : undefined);
  }, []);
  return <div ref={screen} className="contents">{children}</div>;
}

function Heading({ title, text }: { title: string; text: string }) {
  return (
    <div>
      <Dialog.Title className="hr-title-3 flex items-center gap-2"><HrIcon name="lock" size={24} className="shrink-0" />{title}</Dialog.Title>
      <Dialog.Description className="hr-body mt-3">{text}</Dialog.Description>
    </div>
  );
}

function Locked() {
  const minutes = useHrDoor((s) => s.access?.lockMinutes ?? 30);
  const lockFailed = useHrDoor((s) => s.lockFailed);
  const stepWaits = useHrDoor((s) => s.stepWaits);
  return (
    <>
      <Heading title="HR is locked" text={`Type your code to open it. HR locks by itself after ${minutes} minutes without use.`} />
      {lockFailed && (
        <Banner
          tone="warning"
          title="The lock is not complete"
          message="The server did not answer. Check the connection, then lock again."
          action={<Button look="secondary" size="small" onClick={() => void lockHr()}>Lock again</Button>}
        />
      )}
      {stepWaits && <Banner tone="info" title="Your last step is not done yet" message="It goes on by itself after you type your code here." />}
      <CodeForm submitLabel="Open HR" />
      {/* A browser that is remembered asks for no code at the sign-in, and HR stays locked then. */}
      <Note icon="help">No access to your phone? Sign out, and sign in with a backup code. If the sign-in asks for no code, use a private window.</Note>
    </>
  );
}

function DoFirst({ screen }: { screen: Screen }) {
  return (
    <>
      <Heading title={screen.title} text={screen.text} />
      {screen.steps && <ol className="hr-body flex flex-col gap-3">{screen.steps.map((step, index) => <li key={step}>{index + 1}. {step}</li>)}</ol>}
      <div className="flex flex-wrap gap-3 empty:hidden">
        {screen.settings && <ButtonLink icon="settings" to="/settings">Open account settings</ButtonLink>}
        {screen.signOut && <SignOut look={screen.settings ? 'secondary' : 'primary'} size="large" />}
      </div>
    </>
  );
}

function SignOut({ look, size }: { look: 'primary' | 'secondary'; size: 'large' | 'small' }) {
  const { signOut, signingOut } = useSignOut();
  return <Button look={look} size={size} busy={signingOut && 'Signing out'} onClick={() => void signOut()}>Sign out</Button>;
}
