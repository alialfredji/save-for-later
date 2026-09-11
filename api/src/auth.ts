import { timingSafeEqual } from 'node:crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { sendError } from './errors.js';

export function createAuthHook(expectedToken: string) {
  const expected = Buffer.from(expectedToken);
  return async function authenticate(request: FastifyRequest, reply: FastifyReply) {
    const header = request.headers.authorization;
    if (!header?.startsWith('Bearer ')) return sendError(reply, 401, 'UNAUTHORIZED', 'A valid bearer token is required');
    const supplied = Buffer.from(header.slice(7));
    if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
      return sendError(reply, 401, 'UNAUTHORIZED', 'A valid bearer token is required');
    }
  };
}
