/**
 * Puts the platform's WhatsApp forms (Flows) at Meta, and prints what Meta says is wrong with them.
 *
 *   npm run whatsapp:flows --workspace=api                 create or update the drafts, show Meta's validation errors
 *   npm run whatsapp:flows --workspace=api -- --publish    ... and publish what Meta accepts
 *   npm run whatsapp:flows --workspace=api -- --check      only check the JSON against Meta's documented limits (no network)
 *   npm run whatsapp:flows --workspace=api -- --only goods_issue_v2,supplier_return_v2   only those forms: the way to put a new form at Meta
 *       without uploading the others again
 *   npm run whatsapp:flows --workspace=api -- --only purchase_order_v2 --new   create a NEW draft Flow for the form, ignoring its id setting: a
 *       published Flow can no longer be updated (Meta: clone it), so a changed form is a new Flow with a new id to set
 *
 * Needs, in apps/api/.env or the environment: WHATSAPP_PLATFORM_WABA_ID (the platform's WhatsApp Business Account),
 * WHATSAPP_ACCESS_TOKEN, and optionally WHATSAPP_API_URL. A form served live (the three-screen purchase order) is put at Meta only when
 * WHATSAPP_FLOW_ENDPOINT_URL is set to the Flow endpoint's public address (https://<api host>/api/v1/agent-platform/whatsapp/flow-endpoint). A new Flow is created as a draft and its id is printed: put it in
 * WHATSAPP_FLOW_ADD_PRODUCT_ID (and so on) for the app to send the form. While it is a draft, set WHATSAPP_FLOWS_MODE=draft to
 * try it on a phone before publishing. Do not count on updating a published Flow: Meta's error codes say that once published a Flow
 * can no longer be updated (clone it and publish the clone). A change to a form that is in use is therefore a NEW Flow: run this with
 * --new, try it as a draft, publish it, then put its id in the form's id setting (the old Flow stays for messages already sent).
 */
import { config as loadEnv } from 'dotenv';
import { join } from 'path';
import { checkFlowJson } from '../src/modules/agent-platform/flows/flow-json-limits';
import { FlowPublisher, describeValidationError, publishedJson, selectForms } from '../src/modules/agent-platform/flows/flow-publisher';

async function main() {
  // Like prisma.config.ts: apps/api/.env, with variables already set taking precedence.
  loadEnv({ path: join(__dirname, '..', '.env'), quiet: true });
  const flags = process.argv.slice(2);
  const publish = flags.includes('--publish');
  const createNew = flags.includes('--new');
  const onlyAt = flags.findIndex((f) => f === '--only' || f.startsWith('--only='));
  const onlyText = onlyAt < 0 ? undefined : flags[onlyAt]!.includes('=') ? flags[onlyAt]!.split('=')[1] : flags[onlyAt + 1];
  if (onlyAt >= 0 && !onlyText) throw new Error('--only needs the form keys, for example --only goods_issue_v2,supplier_return_v2');
  const forms = selectForms(onlyText?.split(',').map((k) => k.trim()).filter(Boolean));

  if (flags.includes('--check')) {
    let bad = 0;
    for (const def of forms) {
      const violations = checkFlowJson(publishedJson(def));
      console.log(`${def.key}: ${violations.length ? `${violations.length} problem(s)` : 'within Meta’s documented limits'}`);
      for (const v of violations) console.log(`  - ${v.path || '(root)'}: ${v.message}`);
      bad += violations.length;
    }
    process.exit(bad ? 1 : 0);
  }

  const wabaId = process.env.WHATSAPP_PLATFORM_WABA_ID?.trim();
  const token = process.env.WHATSAPP_ACCESS_TOKEN?.trim();
  if (!wabaId || !token) throw new Error('Set WHATSAPP_PLATFORM_WABA_ID and WHATSAPP_ACCESS_TOKEN first.');
  // A live form needs the endpoint's public address on its Flow (the app answers at /api/v1/agent-platform/whatsapp/flow-endpoint).
  const endpointUri = process.env.WHATSAPP_FLOW_ENDPOINT_URL?.trim() || undefined;
  const publisher = new FlowPublisher({ baseUrl: process.env.WHATSAPP_API_URL?.trim() || 'https://graph.facebook.com/v20.0', token, wabaId, endpointUri });

  let failed = false;
  for (const def of forms) {
    if (def.live && !endpointUri) {
      console.log(`\n${def.key} (${def.name}): skipped. It is served live: set WHATSAPP_FLOW_ENDPOINT_URL to the endpoint's public address to put it at Meta.`);
      continue;
    }
    const existing = createNew ? undefined : process.env[def.idSetting]?.trim() || undefined;
    console.log(`\n${def.key} (${def.name}): ${existing ? `updating Flow ${existing}` : 'creating a new draft'}`);
    const result = await publisher.run(def, existing, publish);
    if (!existing) console.log(`  Created Flow id ${result.flowId}.  Set ${def.idSetting}=${result.flowId}`);
    if (result.validationErrors.length) {
      failed = true;
      console.log(`  Meta found ${result.validationErrors.length} problem(s):`);
      for (const e of result.validationErrors) console.log(`  - ${describeValidationError(e)}`);
    } else console.log('  Meta found no problems.');
    const now = await publisher.status(result.flowId);
    console.log(`  Status at Meta: ${now.status ?? 'unknown'}${result.published ? ' (published now)' : publish ? '' : ' (not published: add --publish when ready)'}`);
  }
  process.exit(failed ? 1 : 0);
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
