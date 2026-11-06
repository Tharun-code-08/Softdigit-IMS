import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { Observable, mergeMap } from 'rxjs';
import type { RequestUser } from '../../common/types/request-user';
import { SupportSessionService } from './support-session.service';

@Injectable()
export class SupportSessionAuditInterceptor implements NestInterceptor {
  constructor(private readonly sessions: SupportSessionService) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const request = context.switchToHttp().getRequest<{ user?: RequestUser; method?: string; route?: { path?: string }; params?: Record<string, string> }>();
    const user = request.user;
    if (!user?.supportSessionId || !user.companyId) return next.handle();
    return next.handle().pipe(mergeMap(async (result) => {
      await this.sessions.recordAction({
        sessionId: user.supportSessionId!, companyId: user.companyId!, actorId: user.supportOperatorId ?? user.id,
        action: `${request.method ?? 'REQUEST'} ${request.route?.path ?? 'unknown'}`,
        resourceType: 'HTTP_ROUTE', resourceId: request.params?.id,
      });
      return result;
    }));
  }
}
