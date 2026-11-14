import { BadRequestException, Injectable, PipeTransform } from '@nestjs/common';
import { EXTENSION_ID, KEBAB_KEY, SNAKE_KEY } from './manifest/extension-manifest.schema';

/** Route parameters checked against the manifest identifier formats before they reach a query. */
@Injectable()
export class IdentifierPipe implements PipeTransform<string, string> {
  constructor(
    private readonly pattern: RegExp,
    private readonly name: string,
  ) {}

  transform(value: string): string {
    if (typeof value !== 'string' || !this.pattern.test(value)) throw new BadRequestException(`Invalid ${this.name}`);
    return value;
  }
}

export const extensionIdPipe = new IdentifierPipe(EXTENSION_ID, 'extension id');
export const screenKeyPipe = new IdentifierPipe(KEBAB_KEY, 'screen key');
export const entityKeyPipe = new IdentifierPipe(SNAKE_KEY, 'entity key');
