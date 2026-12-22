
import { Injectable } from '@nestjs/common';

import { ConfigService } from '@nestjs/config';

import { PassportStrategy } from '@nestjs/passport';

import {
  ExtractJwt,
  Strategy,
} from 'passport-jwt';

import { UserRole } from '../../generated/prisma/client.js';

import { PrismaService } from '../../database/prisma.service.js';

interface JwtPayload {
  sub: string;
  role: UserRole;
  sid: string;
}

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(
    configService: ConfigService,
    private readonly prisma: PrismaService,
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),

      ignoreExpiration: false,

      secretOrKey: configService.getOrThrow<string>(
        'jwt.accessSecret',
      ),
    });
  }

  async validate(payload: JwtPayload) {
    const session = await this.prisma.authSession.findFirst({
      where: {
        id: payload.sid,
        userId: payload.sub,
        revokedAt: null,
        expiresAt: {
          gt: new Date(),
        },
        user: {
          isActive: true,
          role: payload.role,
        },
      },
      select: {
        id: true,
        userId: true,
        user: {
          select: {
            role: true,
          },
        },
      },
    });

    if (!session) {
      return null;
    }

    return {
      id: session.userId,
      role: session.user.role,
      sessionId: session.id,
    };
  }
}
