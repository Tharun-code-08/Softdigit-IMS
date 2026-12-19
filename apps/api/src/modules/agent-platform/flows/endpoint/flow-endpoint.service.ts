import { Injectable, Logger } from '@nestjs/common';

/** What Meta sends to a Flow endpoint once decrypted. */
export type FlowRequest = {
  version?: string;
  action?: string;
  screen?: string;
  data?: Record<string, unknown>;
  flow_token?: string;
};

/** What the endpoint answers: the next screen with its data, or only data (a message on the current screen). */
export type FlowEndpointResponse = { screen?: string; data: Record<string, unknown> };

/**
 * One form served live by the endpoint (a purchase order, say). The endpoint finds it by the form's token, then hands
 * it every INIT, data_exchange and BACK request. Nothing registers yet: this is the secure foundation the forms are
 * built on, so until one does, a form request is answered with a message and nothing is changed.
 */
export interface FlowEndpointHandler {
  /** The Flow's key, as in the form's session. */
  readonly key: string;
  /** Whether this handler serves the token's form. */
  serves(flowToken: string): Promise<boolean>;
  handle(request: FlowRequest): Promise<FlowEndpointResponse>;
}

/** Shown on the form when the endpoint cannot serve it (no handler, or an unknown form). */
export const FLOW_UNAVAILABLE_MESSAGE = 'This form is not available right now. Please start again from the menu.';

@Injectable()
export class FlowEndpointService {
  private readonly logger = new Logger(FlowEndpointService.name);
  private readonly handlers: FlowEndpointHandler[] = [];

  register(handler: FlowEndpointHandler): void {
    this.handlers.push(handler);
  }

  /**
   * Answers one decrypted request. Meta's health check ("ping") and its notice that an earlier answer was invalid are
   * answered here; everything else goes to the form that serves the token. A handler that fails never leaks why to the
   * person's phone: the form shows the same message and the error is the caller's to log.
   */
  async handle(request: FlowRequest): Promise<FlowEndpointResponse> {
    if (request.action === 'ping') return { data: { status: 'active' } };
    // Meta tells the endpoint when the phone refused its previous answer (for example a next screen the routing model does not
    // allow). The notice is acknowledged and logged: it is the only way to see why a form stopped on someone's phone. It carries
    // no form data, and the form's token is not logged.
    if (request.data && typeof request.data === 'object' && 'error' in request.data) {
      const text = (value: unknown) => (typeof value === 'string' ? value.slice(0, 300) : '');
      this.logger.warn(`Flow client error: ${text(request.data.error)} on screen ${text(request.screen) || '?'}: ${text(request.data.error_message)}`);
      return { data: { acknowledged: true } };
    }

    const token = typeof request.flow_token === 'string' ? request.flow_token : '';
    if (!token) return { data: { error_message: FLOW_UNAVAILABLE_MESSAGE } };
    for (const handler of this.handlers) {
      if (await handler.serves(token)) return handler.handle(request);
    }
    return { data: { error_message: FLOW_UNAVAILABLE_MESSAGE } };
  }
}
