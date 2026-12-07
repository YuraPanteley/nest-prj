import type { FastifyRequest } from 'fastify';

/**
 * A request that passed `AccessTokenGuard`. The guard stores only the id of
 * the verified user: no email, no role, nothing from the token. Roles are
 * always read from the server data by whoever needs them.
 */
export type AuthenticatedRequest = FastifyRequest & { userId: string };
