// A live run against Adaequare's sandbox, by hand only: skipped unless ADQ_SANDBOX_FILE is set, so CI skips it.
// The sandbox app keys and test GSTIN users come from Adaequare (never commit them): put them in a JSON file and run
//   ADQ_SANDBOX_FILE=<file> npx jest --testMatch "**/gsp/adaequare.sandbox.live.spec.ts"
// File shape: { "einvoice": { "appId", "appSecret", "users": [{ "gstin", "username", "password" }] } }.
// It registers one e-invoice for a 36 (Telangana) test GSTIN, repeats it (same IRN back) and cancels it.
import { readFileSync } from 'node:fs';
import { AdaequareProvider } from './adaequare.provider';
import type { EinvoicePayload } from './gst-portal.provider';

const cfg = JSON.parse(process.env.ADQ_SANDBOX_FILE ? readFileSync(process.env.ADQ_SANDBOX_FILE, 'utf8') : '{"einvoice":{"users":[{"gstin":"36"}]}}') as { einvoice: { appId: string; appSecret: string; users: { gstin: string; username: string; password: string }[] } };
const seller = cfg.einvoice.users.find((u) => u.gstin.startsWith('36'))!;

function provider() {
  const p = new AdaequareProvider();
  p.env = 'sandbox';
  p.appId = cfg.einvoice.appId;
  p.appSecret = cfg.einvoice.appSecret;
  const http = p.http;
  p.http = async (url, init) => {
    const res = await http(url, init);
    const text = await res.text();
    console.log(`${init.method} ${url.replace(/gstin=[^&]+/, 'gstin=…')} -> ${res.status} ${text.slice(0, 600)}`);
    return { status: res.status, text: async () => text };
  };
  return p;
}

const today = new Date(Date.now() + 5.5 * 3600_000);
const dmy = `${String(today.getUTCDate()).padStart(2, '0')}/${String(today.getUTCMonth() + 1).padStart(2, '0')}/${today.getUTCFullYear()}`;
const docNo = `SD${Date.now().toString().slice(-10)}`;

const payload: EinvoicePayload = {
  Version: '1.1',
  TranDtls: { TaxSch: 'GST', SupTyp: 'B2B', RegRev: 'N', IgstOnIntra: 'N' },
  DocDtls: { Typ: 'INV', No: docNo, Dt: dmy },
  SellerDtls: { Gstin: seller.gstin, LglNm: 'Sandbox Seller', Addr1: '1 Main Road', Loc: 'Hyderabad', Pin: 500001, Stcd: '36' },
  BuyerDtls: { Gstin: '37AMBPG7773M002', LglNm: 'Sandbox Buyer', Addr1: '2 Link Road', Loc: 'Vijayawada', Pin: 520001, Stcd: '37', Pos: '37' },
  ItemList: [{ SlNo: '1', PrdDesc: 'Rice', IsServc: 'N', HsnCd: '100630', Qty: 10, Unit: 'KGS', UnitPrice: 50, TotAmt: 500, Discount: 0, AssAmt: 500, GstRt: 5, IgstAmt: 25, CgstAmt: 0, SgstAmt: 0, CesRt: 0, CesAmt: 0, CesNonAdvlAmt: 0, TotItemVal: 525 }],
  ValDtls: { AssVal: 500, CgstVal: 0, SgstVal: 0, IgstVal: 25, CesVal: 0, Discount: 0, RndOffAmt: 0, TotInvVal: 525 },
};

jest.setTimeout(120_000);

(process.env.ADQ_SANDBOX_FILE ? describe : describe.skip)('Adaequare sandbox (live)', () => {
  const p = provider();
  it('signs in, looks up a GSTIN, registers, repeats and cancels an e-invoice', async () => {
    const session = await p.authenticate(seller);
    console.log('signed in until', session.expiresAt.toISOString());
    const buyer = await p.lookupGstin(session, '37AMBPG7773M002');
    console.log('lookup ->', JSON.stringify(buyer));
    const first = await p.generateIrn(session, payload);
    console.log('IRN ->', first.irn, first.ackNumber, first.ackDate.toISOString(), first.signedQrCode.length);
    const again = await p.generateIrn(session, payload);
    console.log('duplicate ->', again.irn === first.irn, again.ackNumber);
    expect(again.irn).toBe(first.irn);
    const cancelled = await p.cancelIrn(session, first.irn, 'DATA_ENTRY_MISTAKE', 'Sandbox test');
    console.log('cancel ->', JSON.stringify(cancelled));
  });
});
