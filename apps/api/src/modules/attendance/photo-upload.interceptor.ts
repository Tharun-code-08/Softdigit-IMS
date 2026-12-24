import { BadRequestException, type CallHandler, type ExecutionContext, Injectable, type NestInterceptor } from '@nestjs/common';
import type { Request, Response } from 'express';
import multer = require('multer');
import type { Observable } from 'rxjs';
import { MAX_PHOTO_BYTES } from './punch-photo';
import { badPhoto } from './punch-refusals';

/** Text fields are not looked at, because the app can be newer than this server. They still take memory. */
const FEW_FIELDS = { fields: 10, fieldSize: 1000 };
const readPhoto = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_PHOTO_BYTES, files: 1, ...FEW_FIELDS } }).single('photo');

/**
 * Reads the upload of a photo. Not the FileInterceptor of Nest: whatever is wrong with an upload that arrived must have the
 * code BAD_PHOTO here, or the phone sends it for ever. Nothing the address does afterwards is caught.
 */
@Injectable()
export class PhotoUploadInterceptor implements NestInterceptor {
  async intercept(context: ExecutionContext, next: CallHandler): Promise<Observable<unknown>> {
    const http = context.switchToHttp();
    const request = http.getRequest<Request>();
    await new Promise<void>((done, refuse) => {
      readPhoto(request, http.getResponse<Response>(), (error?: unknown) => {
        if (!error) done();
        // Cut off on the way: a fault of the network, not of the photo.
        else refuse(request.destroyed && !request.complete ? new BadRequestException('The upload broke off.') : badPhoto());
      });
    });
    return next.handle();
  }
}
