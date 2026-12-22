
import {
  createParamDecorator,
  ExecutionContext,
} from '@nestjs/common';

import { UserRole } from '../../generated/prisma/client.js';

export interface AuthenticatedUser {
  id: string;
  role: UserRole;
  sessionId: string;
}

export const CurrentUser = createParamDecorator(
  (
    _data: unknown,
    context: ExecutionContext,
  ): AuthenticatedUser => {
    const request = context.switchToHttp().getRequest();

    return request.user;
  },
);
