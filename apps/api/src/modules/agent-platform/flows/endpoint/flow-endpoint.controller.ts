import { Controller, Header, Headers, HttpCode, HttpException, Logger, Post, RawBodyRequest, Req, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { Public } from '@/common/decorators/public.decorator';
import { SkipEnvelope } from '@/common/decorators/skip-envelope.decorator';
import { SystemAccess } from '@/common/decorators/system-access.decorator';
import { verifyMetaSignature } from '../../channels/whatsapp/whatsapp-signature.util';
import { decryptFlowRequest, encryptFlowResponse, FlowDecryptionError, type EncryptedFlowRequest } from './flow-crypto';
import { FlowEndpointService, FLOW_UNAVAILABLE_MESSAGE, type FlowRequest } from './flow-endpoint.service';

/** Meta's code for a request whose signature does not check out (its Flow endpoint example answers 432). */
const INVALID_SIGNATURE_STATUS = 432;
/** Meta's code for a request the endpoint cannot decrypt: it then fetches the public key again. */
const CANNOT_DECRYPT_STATUS = 421;

/**
 * The endpoint WhatsApp Flows call for live data (a form that looks things up, or chooses its next screen). Every
 * request is signed with the app secret and encrypted with the endpoint's key; the reply is encrypted too and sent as
 * plain text. The endpoint is off (503) until the private key is set (WHATSAPP_FLOW_PRIVATE_KEY).
 */
@ApiTags('Agent Platform')
@Controller('agent-platform/whatsapp')
export class FlowEndpointController {
  private readonly logger = new Logger(FlowEndpointController.name);

  constructor(
    private readonly config: ConfigService,
    private readonly endpoint: FlowEndpointService,
  ) {}

  /** The PEM key as kept in an environment variable: newlines may be written as \n. */
  private privateKey(): string {
    return (this.config.get<string>('WHATSAPP_FLOW_PRIVATE_KEY') ?? '').replace(/\\n/g, '\n').trim();
  }

  @Public()
  @SystemAccess('WhatsApp Flow endpoint: a form is found by its secret token, across companies, before it can be served for one')
  @SkipEnvelope()
  @Post('flow-endpoint')
  @HttpCode(200)
  @Header('Content-Type', 'text/plain')
  @ApiOperation({ summary: 'WhatsApp Flow data endpoint (signed, encrypted)' })
  async handle(@Req() req: RawBodyRequest<Request>, @Headers('x-hub-signature-256') signature?: string): Promise<string> {
    const key = this.privateKey();
    if (!key) throw new ServiceUnavailableException('The Flow endpoint is not set up');
    const appSecret = this.config.get<string>('WHATSAPP_APP_SECRET')?.trim() ?? '';
    if (!req.rawBody || !verifyMetaSignature(req.rawBody, signature, appSecret)) throw new HttpException('Invalid signature', INVALID_SIGNATURE_STATUS);

    let opened;
    try {
      opened = decryptFlowRequest(req.body as EncryptedFlowRequest, key, this.config.get<string>('WHATSAPP_FLOW_PRIVATE_KEY_PASSPHRASE') || undefined);
    } catch (err) {
      if (err instanceof FlowDecryptionError) throw new HttpException('Cannot decrypt the request', CANNOT_DECRYPT_STATUS);
      throw err;
    }
    let response;
    try {
      response = await this.endpoint.handle(opened.payload as FlowRequest);
    } catch (err) {
      // The reason stays in the log; the person's phone sees only that the form is unavailable.
      this.logger.error(`Flow endpoint: a request failed: ${err instanceof Error ? err.message : String(err)}`);
      response = { data: { error_message: FLOW_UNAVAILABLE_MESSAGE } };
    }
    return encryptFlowResponse(response, opened.aesKey, opened.iv);
  }
}
