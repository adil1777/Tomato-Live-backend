
import {
  Controller,
  Get,
  UseGuards,
} from '@nestjs/common';
import { UserRole } from '../generated/prisma/client.js';

import { JwtAuthGuard } from './guards/jwt-auth.guard.js';
import { RolesGuard } from './guards/roles.guard.js';

import { Roles } from './decorators/roles.decorator.js';
import { CurrentUser } from './decorators/current-user.decorator.js';

@Controller('auth-test')
@UseGuards(JwtAuthGuard, RolesGuard)
export class AuthTestController {
  @Get('customer')
  @Roles(UserRole.CUSTOMER)
  customerRoute() {
    return { message: 'Customer access granted' };
  }

  @Get('rider')
  @Roles(UserRole.RIDER)
  riderRoute() {
    return { message: 'Rider access granted' };
  }

  @Get('admin')
  @Roles(UserRole.ADMIN)
  adminRoute() {
    return { message: 'Admin access granted' };
  }

  @Get('profile')
  profile(@CurrentUser() user: any) {
    return {
      message: 'Authenticated successfully',
      user,
    };
  }
}
