import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import type { Response } from 'express';
import { Observable, tap } from 'rxjs';
import { encodeWarnings, RequestWarnings, WARNINGS_HEADER } from '../context/request-warnings';

/** Sends the request's warnings (RequestWarnings) back in the X-Warnings header of a successful response. */
@Injectable()
export class WarningsHeaderInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') return next.handle();
    return next.handle().pipe(
      tap(() => {
        const warnings = RequestWarnings.list();
        if (!warnings.length) return;
        const response = context.switchToHttp().getResponse<Response>();
        if (!response.headersSent) response.setHeader(WARNINGS_HEADER, encodeWarnings(warnings));
      }),
    );
  }
}
