import { BadRequestException, type CallHandler, type ExecutionContext, Injectable, type NestInterceptor } from '@nestjs/common';
import type { Request, Response } from 'express';
import multer = require('multer');
import type { Observable } from 'rxjs';
import { fileTooLarge, MAX_DOCUMENT_BYTES } from './document-file';

const FEW_FIELDS = { fields: 10, fieldSize: 1000 };
const readDocument = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_DOCUMENT_BYTES, files: 1, ...FEW_FIELDS } }).single('file');

/** Reads the upload of a document. Not the FileInterceptor of Nest, whose refusals have no code and no words for the page. */
@Injectable()
export class DocumentUploadInterceptor implements NestInterceptor {
  async intercept(context: ExecutionContext, next: CallHandler): Promise<Observable<unknown>> {
    const http = context.switchToHttp();
    await new Promise<void>((done, refuse) => {
      readDocument(http.getRequest<Request>(), http.getResponse<Response>(), (error?: unknown) => {
        if (!error) done();
        else refuse(error instanceof multer.MulterError && error.code === 'LIMIT_FILE_SIZE' ? fileTooLarge() : new BadRequestException('The upload did not arrive as it should. Try again.'));
      });
    });
    return next.handle();
  }
}
