# Releasing the phone app

Builds are made by Expo's build service (EAS). Run every command from `apps/mobile`, signed in with
`eas login` to the account that owns the project.

## Profiles (`eas.json`)

| Profile | What it makes | Server it talks to | Label on screen | Update channel | EAS environment |
|---|---|---|---|---|---|
| `development` | A development client, for working on the app | `EXPO_PUBLIC_API_URL`, else the live one | TEST | `development` | development |
| `test` | An APK to install and try | The practice server: `EXPO_PUBLIC_API_URL` and `EXPO_PUBLIC_WEB_URL` are required | TEST | `test` | preview |
| `robot` | An APK for automated runs | As `test` | TEST | `robot` | preview |
| `production` | The store bundle; its version code goes up by itself | The live server | none | `production` | production |

```
eas build --platform android --profile test
eas build --platform android --profile production
```

`eas build` also reads the app config on your computer, where the server addresses kept in EAS may not be there
yet. If a test or robot build stops with `config --json exited with non-zero code: 1`, set
`EXPO_PUBLIC_API_URL` and `EXPO_PUBLIC_WEB_URL` in that terminal too.

The text for the Google Play submission (listing, Data safety form, content rating and reviewer sign-in) is in
[`store/`](store/).

The store, test and robot builds take `https://` addresses only. A test or robot build without both the server
and the website address, or with a `softdigitconsulting.com` address (any subdomain) for either, stops while it
is being built, so that it can never reach the live service. An update published that way does not start.

## What must be set

In the EAS project, under Environment variables, for each environment that needs it. Never put a
value in the repository.

| Name | Needed | What it is |
|---|---|---|
| `EXPO_PUBLIC_API_URL` | `preview`: always, the practice server. `production`: only to use another address than the built-in one | Server address |
| `EXPO_PUBLIC_WEB_URL` | `preview`: always, the practice server (it serves the website too). `production`: only to use another website than the built-in one | Website address for terms, privacy and the pages the app opens there |
| `EXPO_PUBLIC_SENTRY_DSN` | For crash reports; without it none are sent | Crash service address of the phone app |
| `SENTRY_ORG`, `SENTRY_PROJECT` | To upload source maps during the build | Crash service organisation and project |
| `SENTRY_AUTH_TOKEN` | Together with the two above | Token that may upload source maps |
| `GOOGLE_SERVICES_JSON` | For push notifications | File variable holding the Firebase file |

`APP_VARIANT` and `EXPO_NO_METRO_WORKSPACE_ROOT` are set by `eas.json`. Also set
`EXPO_NO_METRO_WORKSPACE_ROOT` to `1` in the EAS environments, so that updates are bundled the way
builds are.

Visibility: give everything but `SENTRY_AUTH_TOKEN` "plain text" or "sensitive". A "secret" variable
cannot be read when an update is published, and the update then reaches no build.

Set `SENTRY_ORG` and `SENTRY_PROJECT` only when the token is there too, or also set
`SENTRY_DISABLE_AUTO_UPLOAD` to `true`: without one of the two the build fails at the upload.

Also needed, outside this repository:

- In the crash service's project settings, switch data scrubbing on and storing IP addresses off. The
  app cleans its reports itself, but a crash in native code is sent without passing through that.
- The Android signing key: EAS makes and keeps it at the first build.
- The Google push key (FCM V1), added in the Expo project's credentials.
- The Google Play account and app. The first upload is done by hand in Play Console; after that
  `eas submit --platform android --profile production` can upload, once it has a service account key.

## Fixes without the store

An over-the-air update carries the JavaScript and pictures only, and reaches a build only when the
native side matches it (`runtimeVersion`: fingerprint). Use it for fixes, not for new features.

```
eas update --channel test --environment preview --message "What was fixed"
eas update --channel production --environment production --rollout-percentage 10 --message "What was fixed"
```

- `eas update` bundles the app on the computer that runs it (`eas build` does the work on Expo's
  machines). Run it from a machine that has the packages of the same lock file installed.
- Publish with the environment of the build it is meant for, from the same commit's dependencies.
- After publishing, check on the EAS dashboard that the update's runtime version is the installed
  build's. If it differs, the update reaches nobody: make a new build instead.
- The app looks for an update at each start and uses it from the next start.
- To take one back: `eas update:rollback`.
- For readable crash reports from an update, upload its source maps afterwards:
  `npx sentry-expo-upload-sourcemaps dist` (with the three `SENTRY_` names set on your computer).

## Each store release

1. Raise `version` in `app.config.ts` and `package.json` (for example 1.0.0 to 1.1.0).
2. All checks pass, the bundle check included (`npm run check:bundle`).
3. Build with `test`, install it on real phones and walk the main jobs.
4. Build with `production`, upload, and roll out in steps.
5. Raise the minimum version in the Control Center only after the new version can be installed from
   the store. A phone below it shows "Update the app".

A section that misbehaves can be switched off for phones in the Control Center without any of this.
