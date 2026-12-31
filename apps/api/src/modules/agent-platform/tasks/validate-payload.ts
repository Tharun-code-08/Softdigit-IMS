import { plainToInstance, type ClassConstructor } from 'class-transformer';
import { validate, type ValidationError } from 'class-validator';
import { ToolRefusal } from '../ai/tools/tool-refusal';

/**
 * Agent runners call services directly with an LLM-built payload, skipping the
 * REST ValidationPipe. Apply the same DTO rules here (same options as the
 * global pipe) so a draft can't create data the API would reject.
 */
export async function validateAsDto<T extends object>(dto: ClassConstructor<T>, payload: unknown): Promise<T> {
  const instance = plainToInstance(dto, payload, { enableImplicitConversion: true });
  const errors = await validate(instance, { whitelist: true, forbidUnknownValues: false });
  if (errors.length > 0) {
    const messages = errors.flatMap((e) => messagesOf(e));
    throw new ToolRefusal(`Invalid draft: ${messages.join('; ')}`);
  }
  return instance;
}

/** An error inside a list (a product's warehouse) sits in `children`: name the field itself, not just "plants". */
function messagesOf(error: ValidationError, path = ''): string[] {
  const own = Object.values(error.constraints ?? {}).map((message) => (path ? `${path}: ${message}` : message));
  const nested = (error.children ?? []).flatMap((child) => messagesOf(child, path ? `${path}.${error.property}` : error.property));
  return own.length || nested.length ? [...own, ...nested] : [`${path ? `${path}.` : ''}${error.property} is invalid`];
}
