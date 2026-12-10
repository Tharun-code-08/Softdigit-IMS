import 'reflect-metadata';
import { SELF_DECLARED_DEPS_METADATA } from '@nestjs/common/constants';

/**
 * email-sender.service, workspace-mail.service, workspace-notices.service, sender-domain-ses.service and
 * common/mail/mail.service import each other in a ring. Whichever of them is imported first is still loading when the others'
 * decorators run, so a plain @Inject(Class) there records `undefined`, and @Optional() then injects
 * null without an error. That is how a workspace's Softdigit address stopped sending for any process
 * that imported workspace-mail.service first (test/workspace-mail.e2e-spec.ts does; the app does not).
 *
 * Each case loads the ring starting from one file, in a fresh module registry, and checks that every
 * constructor token these services declare is still there: a class, a token or a forward reference.
 */
const RING: Record<string, string> = {
  './email-sender.service': 'EmailSenderService',
  './workspace-mail.service': 'WorkspaceMailService',
  './workspace-notices.service': 'WorkspaceNoticesService',
  './sender-domain-ses.service': 'SenderDomainSesService',
  '../../common/mail/mail.service': 'MailService',
};

describe('mail services: constructor tokens survive any import order', () => {
  it.each(Object.keys(RING))('with %s imported first', (first) => {
    jest.isolateModules(() => {
      require(first);
      const lost: string[] = [];
      for (const [file, name] of Object.entries(RING)) {
        const service = (require(file) as Record<string, object>)[name];
        const declared = (Reflect.getMetadata(SELF_DECLARED_DEPS_METADATA, service) ?? []) as { index: number; param: unknown }[];
        // Every one of these services names at least one dependency with @Inject; none found means the lookup is wrong.
        expect({ name, declared: declared.length > 0 }).toEqual({ name, declared: true });
        lost.push(...declared.filter((dep) => dep.param === undefined).map((dep) => `${name} constructor parameter ${dep.index}`));
      }
      expect(lost).toEqual([]);
    });
  });
});
