import { EgressBlockedError } from '@/common/net/safe-egress';
import { policyFor } from '@/common/workflow-engine/connectors/connector-test-kit';
import { GoogleSheetsError, readValues, sheetsRequest, type GoogleSheetsAccess } from './google-sheets-api';
import { fakeGoogleSheets, SPREADSHEET_ID } from './google-sheets-test-kit';

const call = (deps: ReturnType<typeof fakeGoogleSheets>['deps'], host = 'sheets.googleapis.com') => ({ policy: policyFor(host)(), deps, purpose: 'test' });

describe('sheetsRequest', () => {
  it('sends the token as a Bearer token and reads the answer', async () => {
    const google = fakeGoogleSheets({ Stock: [['SKU'], ['PEN-01']] });
    expect(await readValues(google.access, SPREADSHEET_ID, "'Stock'!A:A", call(google.deps))).toEqual([['SKU'], ['PEN-01']]);
    expect(google.requests[0]).toMatchObject({ method: 'GET', path: "/values/'Stock'!A:A", auth: 'Bearer ya29.test-token' });
    expect(google.requests[0].query).toEqual({ majorDimension: 'ROWS', valueRenderOption: 'UNFORMATTED_VALUE', dateTimeRenderOption: 'FORMATTED_STRING' });
  });

  it('drops a token Google refuses and tries once more with a fresh one', async () => {
    const google = fakeGoogleSheets({ Stock: [['SKU']] }, { failOnce: 401 });
    expect(await readValues(google.access, SPREADSHEET_ID, "'Stock'!A:A", call(google.deps))).toEqual([['SKU']]);
    expect(google.dropped()).toBe(1);
    expect(google.requests).toHaveLength(2);
  });

  it("classifies Google's answers: throttling and outages are retried, a missing spreadsheet needs a person", async () => {
    for (const [status, retryable] of [[429, true], [503, true], [404, false], [400, false]] as const) {
      const google = fakeGoogleSheets({}, { fail: status });
      const err = await sheetsRequest(google.access, 'GET', SPREADSHEET_ID, {}, call(google.deps)).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(GoogleSheetsError);
      expect(err).toMatchObject({ retryable, status });
    }
  });

  it('asks for no token for a host the egress policy does not allow', async () => {
    const google = fakeGoogleSheets({});
    const token = jest.fn(async () => 'x');
    const access: GoogleSheetsAccess = { ...google.access, token };
    await expect(sheetsRequest(access, 'GET', SPREADSHEET_ID, {}, call(google.deps, 'hooks.example.com'))).rejects.toBeInstanceOf(EgressBlockedError);
    expect(token).not.toHaveBeenCalled();
    expect(google.requests).toEqual([]);
  });

  it("reports a service account Google will not sign in as one that needs a person, unless Google may answer later", async () => {
    const google = fakeGoogleSheets({});
    const refused: GoogleSheetsAccess = { ...google.access, token: async () => Promise.reject(Object.assign(new Error('token endpoint answered HTTP 400 (invalid_grant)'), { retryable: false })) };
    await expect(sheetsRequest(refused, 'GET', SPREADSHEET_ID, {}, call(google.deps))).rejects.toMatchObject({ message: 'service account: token endpoint answered HTTP 400 (invalid_grant)', retryable: false });
  });
});
