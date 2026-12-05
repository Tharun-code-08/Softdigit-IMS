import { ExecutionContext, Injectable, Optional } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import {
  InjectThrottlerOptions,
  InjectThrottlerStorage,
  ThrottlerGuard,
  type ThrottlerLimitDetail,
  type ThrottlerModuleOptions,
  type ThrottlerStorage,
} from "@nestjs/throttler";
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
 */
@Injectable()
export class SecurityThrottlerGuard extends ThrottlerGuard {
  constructor(
    @InjectThrottlerOptions() options: ThrottlerModuleOptions,
    @InjectThrottlerStorage() storageService: ThrottlerStorage,
    reflector: Reflector,
    @Optional() private readonly securityEvents?: SecurityEventsService,
  ) {
    super(options, storageService, reflector);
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
