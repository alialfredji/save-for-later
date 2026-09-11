import type { FastifyError, FastifyInstance, FastifyReply } from 'fastify';
import { ZodError } from 'zod';

export class ApiError extends Error {
  constructor(public statusCode: number, public code: string, message: string) {
    super(message);
  }
}

export function sendError(reply: FastifyReply, statusCode: number, code: string, message: string) {
  return reply.code(statusCode).send({ error: { code, message } });
}

export function installErrorHandler(app: FastifyInstance) {
  app.setNotFoundHandler((_request, reply) => sendError(reply, 404, 'NOT_FOUND', 'Route not found'));
  app.setErrorHandler((error: FastifyError | ApiError | ZodError, request, reply) => {
    if (error instanceof ZodError) return sendError(reply, 400, 'INVALID_REQUEST', error.issues[0]?.message ?? 'Invalid request');
    if (error instanceof ApiError) return sendError(reply, error.statusCode, error.code, error.message);
    if ('statusCode' in error && error.statusCode === 413) return sendError(reply, 413, 'PAYLOAD_TOO_LARGE', 'Request body is too large');
    if ('statusCode' in error && error.statusCode === 429) return sendError(reply, 429, 'RATE_LIMITED', 'Too many requests');
    if ('statusCode' in error && error.statusCode && error.statusCode >= 400 && error.statusCode < 500) {
      return sendError(reply, error.statusCode, 'INVALID_REQUEST', 'Invalid request');
    }
    request.log.error({ err: error }, 'request failed');
    return sendError(reply, 500, 'INTERNAL_ERROR', 'Internal server error');
  });
}
