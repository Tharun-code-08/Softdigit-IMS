import { parseDocumentRequest } from './document-request';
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
