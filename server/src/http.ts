import type { FastifyReply } from 'fastify';
import type { ApiError } from '../../shared/src/api.ts';

export function fail(reply: FastifyReply, status: number, error: string, message: string): FastifyReply {
  const body: ApiError = { error, message };
  return reply.code(status).send(body);
}
