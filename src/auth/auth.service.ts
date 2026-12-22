
import {
  ConflictException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';

import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { UserRole } from '../generated/prisma/client.js';

import * as bcrypt from 'bcrypt';

import {
  createHash,
  randomUUID,
  timingSafeEqual,
} from 'crypto';

import { PrismaService } from '../database/prisma.service.js';

import { RegisterDto } from './dto/register.dto.js';
import { LoginDto } from './dto/login.dto.js';

interface TokenPayload {
  sub: string;
  role: UserRole;
  sid: string;
}

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
    private readonly config: ConfigService,
  ) {}

  private hashToken(token: string): string {
    return createHash('sha256')
      .update(token)
      .digest('hex');
  }

  private safeCompare(a: string, b: string): boolean {
    const first = Buffer.from(a);
    const second = Buffer.from(b);

    return (
      first.length === second.length &&
      timingSafeEqual(first, second)
    );
  }

  private async generateTokens(
    userId: string,
    role: UserRole,
    sessionId: string,
  ) {
    const payload: TokenPayload = {
      sub: userId,
      role,
      sid: sessionId,
    };

    const accessToken = await this.jwtService.signAsync(
      payload,
      {
        secret: this.config.getOrThrow<string>(
          'jwt.accessSecret',
        ),
        expiresIn: '15m',
      },
    );

    const refreshToken = await this.jwtService.signAsync(
      payload,
      {
        secret: this.config.getOrThrow<string>(
          'jwt.refreshSecret',
        ),
        expiresIn: '7d',
      },
    );

    return {
      accessToken,
      refreshToken,
      refreshTokenHash: this.hashToken(refreshToken),
    };
  }

  private async createSession(
    userId: string,
    role: UserRole,
  ) {
    const sessionId = randomUUID();

    const tokens = await this.generateTokens(
      userId,
      role,
      sessionId,
    );

    await this.prisma.authSession.create({
      data: {
        id: sessionId,
        userId,
        refreshTokenHash: tokens.refreshTokenHash,
        expiresAt: new Date(
          Date.now() + 7 * 24 * 60 * 60 * 1000,
        ),
      },
    });

    return {
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
    };
  }

  async register(dto: RegisterDto) {
    const existingUser = await this.prisma.user.findFirst({
      where: {
        OR: [
          { email: dto.email },
          { phone: dto.phone },
        ],
      },
      select: { id: true },
    });

    if (existingUser) {
      throw new ConflictException(
        'Email or phone number already registered',
      );
    }

    const passwordHash = await bcrypt.hash(
      dto.password,
      12,
    );

    const user = await this.prisma.user.create({
      data: {
        email: dto.email,
        phone: dto.phone,
        passwordHash,
        role: UserRole.CUSTOMER,
        customer: {
          create: {},
        },
      },
      select: {
        id: true,
        email: true,
        role: true,
      },
    });

    const tokens = await this.createSession(
      user.id,
      user.role,
    );

    return {
      user,
      ...tokens,
    };
  }

  async login(dto: LoginDto) {
    const user = await this.prisma.user.findUnique({
      where: {
        email: dto.email,
      },
    });

    if (!user || !user.isActive) {
      throw new UnauthorizedException(
        'Invalid email or password',
      );
    }

    const passwordMatches = await bcrypt.compare(
      dto.password,
      user.passwordHash,
    );

    if (!passwordMatches) {
      throw new UnauthorizedException(
        'Invalid email or password',
      );
    }

    const tokens = await this.createSession(
      user.id,
      user.role,
    );

    return {
      user: {
        id: user.id,
        email: user.email,
        role: user.role,
      },
      ...tokens,
    };
  }

  async refresh(refreshToken: string) {
    let payload: TokenPayload;

    try {
      payload = await this.jwtService.verifyAsync<TokenPayload>(
        refreshToken,
        {
          secret: this.config.getOrThrow<string>(
            'jwt.refreshSecret',
          ),
        },
      );
    } catch {
      throw new UnauthorizedException(
        'Invalid or expired refresh token',
      );
    }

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
        refreshTokenHash: true,
        userId: true,
        user: {
          select: {
            role: true,
          },
        },
      },
    });

    const suppliedHash = this.hashToken(refreshToken);

    if (
      !session ||
      !this.safeCompare(
        session.refreshTokenHash,
        suppliedHash,
      )
    ) {
      throw new UnauthorizedException(
        'Invalid or expired refresh token',
      );
    }

    const newSessionId = randomUUID();

    const tokens = await this.generateTokens(
      session.userId,
      session.user.role,
      newSessionId,
    );

    await this.prisma.$transaction(async (tx) => {
      const revoked = await tx.authSession.updateMany({
        where: {
          id: session.id,
          revokedAt: null,
          refreshTokenHash: suppliedHash,
        },
        data: {
          revokedAt: new Date(),
          replacedById: newSessionId,
        },
      });

      if (revoked.count !== 1) {
        throw new UnauthorizedException(
          'Refresh token has already been used',
        );
      }

      await tx.authSession.create({
        data: {
          id: newSessionId,
          userId: session.userId,
          refreshTokenHash: tokens.refreshTokenHash,
          expiresAt: new Date(
            Date.now() + 7 * 24 * 60 * 60 * 1000,
          ),
        },
      });
    });

    return {
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
    };
  }

  async logout(sessionId: string) {
    await this.prisma.authSession.updateMany({
      where: {
        id: sessionId,
        revokedAt: null,
      },
      data: {
        revokedAt: new Date(),
      },
    });

    return {
      message: 'Logged out successfully',
    };
  }

  async getProfile(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: {
        id: userId,
      },
      select: {
        id: true,
        email: true,
        phone: true,
        role: true,
        isActive: true,
        createdAt: true,
      },
    });

    if (!user) {
      throw new UnauthorizedException(
        'User account not found',
      );
    }

    return user;
  }
}
