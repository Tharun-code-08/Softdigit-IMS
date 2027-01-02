import { router } from 'expo-router';
import { Panel } from '@/components/kit/Panel';
import { requestSignOut } from '@/components/SignOutSheet';
import { Button } from '@/components/ui';
import { OTHER_SIGN_IN } from '@/lib/people';

/** In place of a button that the server would refuse for the way the person has signed in. `refused`: its own words, once it has. */
export function OtherSignIn({ refused }: { refused?: string | null }) {
  async function signOut() {
    if (await requestSignOut()) router.replace('/(auth)/sign-in');
  }
  return (
    <Panel title={OTHER_SIGN_IN.title} text={refused ?? OTHER_SIGN_IN.text}>
      <Button label="Sign out and sign in another way" variant="secondary" onPress={() => void signOut()} />
    </Panel>
  );
}
