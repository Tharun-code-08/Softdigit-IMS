import { ExecutionContext, Injectable, Optional } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Reflector } from "@nestjs/core";
import {
  InjectThrottlerOptions,
  InjectThrottlerStorage,
  ThrottlerGuard,
  type ThrottlerLimitDetail,
  type ThrottlerModuleOptions,
  type ThrottlerRequest,
  type ThrottlerStorage,
} from "@nestjs/throttler";
import { readAccessToken } from "../auth/access-token";
import { IS_PUBLIC_KEY } from "../decorators/public.decorator";
import { SecurityEventsService } from "./security-events.service";

/** "120 per 60s": the limit that refused; nothing from the request. */
export function rateLimitDetail(
  detail: Pick<ThrottlerLimitDetail, "limit" | "ttl">,
): string {
  return `${detail.limit} per ${Math.round(detail.ttl / 1000)}s`;
}

/**
 * The global throttler, recording each refusal (429) as a `rate_limited` security event before refusing as usual
 * (follow-up to release 8). It runs before sign-in checks, so the event has the address and route, not the account.
 * Recording never delays or changes the refusal, and the per-address flood cap of the events store applies.
 *
 * The general limit (`global`) counts a signed-in person, so that the people of one shop, who share its internet address,
 * do not use up each other's. Everything else is counted by address: whoever is not signed in, routes that need no
 * sign-in, and the limit for passwords and codes (`auth`).
 */
@Injectable()
export class SecurityThrottlerGuard extends ThrottlerGuard {
  constructor(
    @InjectThrottlerOptions() options: ThrottlerModuleOptions,
    @InjectThrottlerStorage() storageService: ThrottlerStorage,
    reflector: Reflector,
    @Optional() private readonly securityEvents?: SecurityEventsService,
    @Optional() private readonly config?: ConfigService,
  ) {
    super(options, storageService, reflector);
  }

  protected async handleRequest(request: ThrottlerRequest): Promise<boolean> {
    const person =
      request.throttler.name === "global"
        ? this.signedInPerson(request.context)
        : null;
    return super.handleRequest(
      person ? { ...request, getTracker: () => `user:${person}` } : request,
    );
  }

  /** From the token itself, as the auth guard has not run yet. */
  private signedInPerson(context: ExecutionContext): string | null {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic || !this.config) return null;
    const { headers } = context
      .switchToHttp()
      .getRequest<{ headers?: Record<string, unknown> }>();
    return readAccessToken(this.config, headers?.authorization)?.sub ?? null;
  }

  protected async throwThrottlingException(
    context: ExecutionContext,
    detail: ThrottlerLimitDetail,
  ): Promise<void> {
    const req = context
      .switchToHttp()
      .getRequest<
        | {
            ip?: string;
            route?: { path?: string };
            originalUrl?: string;
            url?: string;
          }
        | undefined
      >();
    // Not awaited, so the refusal is never delayed; the catch keeps a failed write from becoming an unhandled rejection.
    void this.securityEvents
      ?.record({
        kind: "rate_limited",
        ipAddress: req?.ip ?? null,
        // The route pattern, or the path without its query string (a query can carry a token).
        path:
          req?.route?.path ??
          (req?.originalUrl ?? req?.url)?.split("?")[0] ??
          null,
        detail: rateLimitDetail(detail),
      })
      .catch(() => undefined);
    return super.throwThrottlingException(context, detail);
  }
}
