/** Where somebody is signed in (Settings, Security). */
import { moment, one, text, z, type Answer } from './shape';

/** `restored`: it came back by itself on a new phone. */
const signIn = z.object({ id: text, deviceName: z.nullable(text), client: z.nullable(text), userAgent: z.nullable(text), lastSeenAt: moment, restored: z.boolean() });
export const signInList = one('signins.list', 'GET', '/auth/sessions', z.object({ sessions: z.array(signIn) }));

export type SignInAnswer = NonNullable<Answer<typeof signInList>['sessions']>[number];
