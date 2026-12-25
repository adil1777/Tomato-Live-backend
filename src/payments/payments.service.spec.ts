import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ConfigService } from '@nestjs/config';
import { UnauthorizedException } from '@nestjs/common';
import { createHmac } from 'node:crypto';

import { PaymentsService } from './payments.service.js';
import { PrismaService } from '../database/prisma.service.js';

describe('PaymentsService signature verification', () => {
  let service: PaymentsService;

  const secret = 'whsec_aiopen_r2_test';

  beforeEach(() => {
    const config = {
      getOrThrow: vi.fn().mockReturnValue(secret),
    } as unknown as ConfigService;

    service = new PaymentsService(
      {} as PrismaService,
      config,
    );
  });

  function createSignature(body: string, timestamp: number) {
    const signature = createHmac('sha256', secret)
      .update(`${timestamp}.${body}`)
      .digest('hex');

    return `t=${timestamp},v1=${signature}`;
  }

  it('should accept a valid signature', () => {
    const timestamp = Math.floor(Date.now() / 1000);
    const body = Buffer.from('{"test":true}');

    const signature = createSignature(
      body.toString(),
      timestamp,
    );

    expect(() =>
      (service as any).verifySignature(body, signature),
    ).not.toThrow();
  });

  it('should reject an invalid signature', () => {
    const timestamp = Math.floor(Date.now() / 1000);
    const body = Buffer.from('{"test":true}');

    expect(() =>
      (service as any).verifySignature(
        body,
        `t=${timestamp},v1=${'a'.repeat(64)}`,
      ),
    ).toThrow(UnauthorizedException);
  });

  it('should reject an expired timestamp', () => {
    const timestamp =
      Math.floor(Date.now() / 1000) - 600;

    const body = Buffer.from('{"test":true}');
    const signature = createSignature(
      body.toString(),
      timestamp,
    );

    expect(() =>
      (service as any).verifySignature(body, signature),
    ).toThrow(UnauthorizedException);
  });

  it('should reject a missing signature', () => {
    expect(() =>
      (service as any).verifySignature(
        Buffer.from('{}'),
        '',
      ),
    ).toThrow(UnauthorizedException);
  });
});