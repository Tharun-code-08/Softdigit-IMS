import { BadRequestException, type CallHandler, type ExecutionContext, type HttpException, Injectable, type NestInterceptor, type Type } from '@nestjs/common';
import type { Request, Response } from 'express';
import multer = require('multer');
import type { Observable } from 'rxjs';

const FEW_FIELDS = { fields: 10, fieldSize: 1000 };

/** Reads the one file of an upload into memory. Not the FileInterceptor of Nest, whose refusals have no code and no words for the page. */
export function oneFileUpload(field: string, mostBytes: number, tooLarge: () => HttpException, longestField = FEW_FIELDS.fieldSize): Type<NestInterceptor> {
  const read = multer({ storage: multer.memoryStorage(), limits: { fileSize: mostBytes, files: 1, ...FEW_FIELDS, fieldSize: longestField } }).single(field);

  @Injectable()
  class OneFileUpload implements NestInterceptor {
    async intercept(context: ExecutionContext, next: CallHandler): Promise<Observable<unknown>> {
      const http = context.switchToHttp();
      await new Promise<void>((done, refuse) => {
        read(http.getRequest<Request>(), http.getResponse<Response>(), (error?: unknown) => {
          if (!error) done();
          else refuse(error instanceof multer.MulterError && error.code === 'LIMIT_FILE_SIZE' ? tooLarge() : new BadRequestException('The upload did not arrive as it should. Try again.'));
        });
      });
      return next.handle();
    }
  }
  return OneFileUpload;
}
