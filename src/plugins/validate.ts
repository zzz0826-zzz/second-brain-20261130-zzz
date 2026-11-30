import { z } from 'zod';
import { AppError } from './error';

export function parse<T extends z.ZodTypeAny>(schema: T, value: unknown): z.infer<T> {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw new AppError('VALIDATION_ERROR', 400, '请求参数不合法', result.error.flatten());
  }
  return result.data;
}

export function parseParams<T extends z.ZodTypeAny>(schema: T, value: unknown): z.infer<T> {
  return parse(schema, value);
}
