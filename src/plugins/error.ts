import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';

export class AppError extends Error {
  constructor(
    public readonly code: string,
    public readonly statusCode: number,
    message: string,
    public readonly details?: unknown
  ) {
    super(message);
    this.name = 'AppError';
  }
}

export const Errors = {
  unauthorized: () => new AppError('UNAUTHORIZED', 401, '请先登录'),
  notFound: () => new AppError('NOT_FOUND', 404, '资源不存在'),
  badRequest: (message: string, details?: unknown) => new AppError('BAD_REQUEST', 400, message, details),
};

export async function errorHandler(
  error: unknown,
  req: FastifyRequest,
  reply: FastifyReply
): Promise<void> {
  if (error instanceof AppError) {
    await reply.code(error.statusCode).send({
      code: error.code,
      message: error.message,
      details: error.details ?? null,
      requestId: String(req.id),
    });
    return;
  }
  if (error instanceof SyntaxError && 'body' in error) {
    await reply.code(400).send({
      code: 'INVALID_JSON',
      message: '请求体不是合法 JSON',
      details: null,
      requestId: String(req.id),
    });
    return;
  }
  const status = (error as { statusCode?: number }).statusCode;
  if (status === 413) {
    await reply.code(413).send({
      code: 'PAYLOAD_TOO_LARGE',
      message: '请求体过大',
      details: null,
      requestId: String(req.id),
    });
    return;
  }
  if (status === 429) {
    await reply.code(429).send({
      code: 'RATE_LIMITED',
      message: '请求过于频繁，请稍后再试',
      details: null,
      requestId: String(req.id),
    });
    return;
  }
  req.log.error({ err: error }, '未处理异常');
  await reply.code(500).send({
    code: 'INTERNAL',
    message: '服务器内部错误',
    details: null,
    requestId: String(req.id),
  });
}

export function installErrorHandler(app: FastifyInstance): void {
  app.setErrorHandler(errorHandler);
}
