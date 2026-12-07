import { createParamDecorator, ExecutionContext } from '@nestjs/common';

import { AuthenticatedRequest } from './authenticated-request';

/**
 * The id of the user that `AccessTokenGuard` verified. Use it only on a route
 * that has the guard, otherwise there is no user and the value is undefined.
 */
export const CurrentUserId = createParamDecorator(
  (_data: unknown, context: ExecutionContext): string =>
    context.switchToHttp().getRequest<AuthenticatedRequest>().userId,
);
