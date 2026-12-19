import { parseActivityRequest } from './activity-request';
import { parseDocumentRequest } from './document-request';
import { parseFillRequest } from './fill-request';
import { parseReceiveRequest } from './receive-request';
import { parseSalesRequest } from './sales-request';
import { TYPED_MAX } from './typed-limit';

describe('very long messages are not read as typed requests', () => {
  it.each([
    ['sales', parseSalesRequest, 'confirm SO 42'],
    ['receive', parseReceiveRequest, 'receive PO 42'],
    ['document', parseDocumentRequest, 'send invoice 42'],
  ] as const)('%s', (_name, parse, request) => {
    // Padding that the parser would otherwise strip away, so only the bound refuses it.
    expect(parse(`${request}${' '.repeat(TYPED_MAX - request.length)}`)).not.toBeNull();
    expect(parse(`${request}${' '.repeat(TYPED_MAX)}`)).toBeNull();
    expect(parse('!'.repeat(200_000))).toBeNull();
  });
});

describe('the other typed requests are bounded too', () => {
  it('a very long message is not read as a fill-in or an activity request, and quickly', () => {
    const long = `fill ${' '.repeat(70_000)}`;
    const start = Date.now();
    expect(parseFillRequest(long)).toBeNull();
    expect(parseActivityRequest(`whatsapp activity${' '.repeat(70_000)}!`)).toBeNull();
    expect(Date.now() - start).toBeLessThan(500);
    expect(parseFillRequest('fill #4')).toEqual({ taskNumber: 4 });
    expect(parseActivityRequest('whatsapp activity')).toEqual({});
  });
});
