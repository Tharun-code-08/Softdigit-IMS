import { createSign, generateKeyPairSync } from 'crypto';
import { isSnsUrl, parseSnsMessage, snsStringToSign, verifySnsSignature, type SnsMessage } from './sns-message';

/**
 * The delivery-events webhook is a public URL. A message is believed only when Amazon signed
 * it and the signing certificate comes from an Amazon SNS host.
 */
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const certificate = publicKey.export({ type: 'spki', format: 'pem' }).toString();
const CERT_URL = 'https://sns.ap-south-1.amazonaws.com/SimpleNotificationService-abc123.pem';

function signed(over: Partial<SnsMessage> = {}, version: '1' | '2' = '2'): SnsMessage {
  const message = {
    Type: 'Notification', MessageId: 'm-1', TopicArn: 'arn:aws:sns:ap-south-1:123456789012:ses-events',
    Message: '{"eventType":"Delivery"}', Timestamp: '2027-02-06T10:00:00.000Z', SignatureVersion: version, Signature: '', SigningCertURL: CERT_URL,
    ...over,
  } as SnsMessage;
  message.Signature = createSign(version === '1' ? 'RSA-SHA1' : 'RSA-SHA256').update(snsStringToSign(message), 'utf8').sign(privateKey, 'base64');
  return message;
}
const fetchOurs = jest.fn(async () => certificate);
beforeEach(() => fetchOurs.mockClear());

describe('parseSnsMessage', () => {
  it('reads an envelope from text or from an already parsed body', () => {
    const message = signed();
    expect(parseSnsMessage(JSON.stringify(message))).toEqual(message);
    expect(parseSnsMessage(message)).toEqual(message);
  });

  it('refuses anything that is not a complete envelope', () => {
    const message = signed();
    expect(parseSnsMessage('not json')).toBeNull();
    expect(parseSnsMessage('[]')).toBeNull();
    expect(parseSnsMessage(null)).toBeNull();
    expect(parseSnsMessage({ ...message, Signature: '' })).toBeNull();
    expect(parseSnsMessage({ ...message, Type: 'Other' })).toBeNull();
    expect(parseSnsMessage({ ...message, TopicArn: 5 })).toBeNull();
    expect(parseSnsMessage({ ...message, SubscribeURL: { href: 'x' } })).toBeNull();
  });
});

describe('isSnsUrl', () => {
  it('accepts only https links on an Amazon SNS host', () => {
    expect(isSnsUrl(CERT_URL)).toBe(true);
    expect(isSnsUrl('https://sns.us-east-1.amazonaws.com/?Action=ConfirmSubscription&Token=t')).toBe(true);
    for (const url of [
      undefined, '', 'not a url', 'http://sns.ap-south-1.amazonaws.com/cert.pem', 'https://sns.ap-south-1.amazonaws.com.evil.test/cert.pem',
      'https://evil.test/sns.ap-south-1.amazonaws.com/cert.pem', 'https://s3.amazonaws.com/bucket/cert.pem', 'https://user@sns.ap-south-1.amazonaws.com/cert.pem',
      'https://sns.ap-south-1.amazonaws.com:8443/cert.pem', 'https://127.0.0.1/cert.pem',
    ]) {
      expect([url, isSnsUrl(url)]).toEqual([url, false]);
    }
  });
});

describe('snsStringToSign', () => {
  it('lists the signed fields in order, with Subject only when there is one', () => {
    expect(snsStringToSign(signed())).toBe(
      'Message\n{"eventType":"Delivery"}\nMessageId\nm-1\nTimestamp\n2027-02-06T10:00:00.000Z\nTopicArn\narn:aws:sns:ap-south-1:123456789012:ses-events\nType\nNotification\n',
    );
    expect(snsStringToSign(signed({ Subject: 'Amazon SES Email Event Notification' }))).toContain('MessageId\nm-1\nSubject\nAmazon SES Email Event Notification\nTimestamp\n');
  });

  it('signs the confirmation link and token of a subscription message', () => {
    const text = snsStringToSign(signed({ Type: 'SubscriptionConfirmation', SubscribeURL: 'https://sns.ap-south-1.amazonaws.com/?confirm', Token: 'tok' }));
    expect(text).toContain('SubscribeURL\nhttps://sns.ap-south-1.amazonaws.com/?confirm\n');
    expect(text).toContain('Token\ntok\n');
  });
});

describe('verifySnsSignature', () => {
  it('accepts a message Amazon signed, with either signature version', async () => {
    await expect(verifySnsSignature(signed(), fetchOurs)).resolves.toBe(true);
    await expect(verifySnsSignature(signed({}, '1'), fetchOurs)).resolves.toBe(true);
    await expect(verifySnsSignature(signed({ Subject: 'Hello' }), fetchOurs)).resolves.toBe(true);
  });

  it('refuses a message changed after signing', async () => {
    const message = signed();
    await expect(verifySnsSignature({ ...message, Message: '{"eventType":"Bounce"}' }, fetchOurs)).resolves.toBe(false);
    await expect(verifySnsSignature({ ...message, TopicArn: 'arn:aws:sns:ap-south-1:999999999999:other' }, fetchOurs)).resolves.toBe(false);
    await expect(verifySnsSignature({ ...message, Signature: 'AAAA' }, fetchOurs)).resolves.toBe(false);
  });

  it('refuses a message signed with someone else\'s key', async () => {
    const other = generateKeyPairSync('rsa', { modulusLength: 2048 }).publicKey.export({ type: 'spki', format: 'pem' }).toString();
    await expect(verifySnsSignature(signed(), async () => other)).resolves.toBe(false);
  });

  it('never fetches a certificate from anywhere but an SNS host', async () => {
    for (const url of ['https://evil.test/cert.pem', 'http://sns.ap-south-1.amazonaws.com/cert.pem', 'https://sns.ap-south-1.amazonaws.com/cert.txt']) {
      await expect(verifySnsSignature(signed({ SigningCertURL: url }), fetchOurs)).resolves.toBe(false);
    }
    expect(fetchOurs).not.toHaveBeenCalled();
  });

  it('refuses an unknown signature version, a failed fetch and a certificate that is not one', async () => {
    await expect(verifySnsSignature({ ...signed(), SignatureVersion: '3' }, fetchOurs)).resolves.toBe(false);
    await expect(verifySnsSignature(signed(), async () => { throw new Error('offline'); })).resolves.toBe(false);
    await expect(verifySnsSignature(signed(), async () => 'garbage')).resolves.toBe(false);
  });
});
