import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';

import { createTestApp } from './test-app.js';

describe('Tracking API (e2e)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    app = await createTestApp();
  });

  afterAll(async () => {
    if (app) {
      await app.close();
    }
  });

  it('should reject unauthenticated tracking requests', async () => {
    await request(app.getHttpServer())
      .get(
        '/api/orders/00000000-0000-4000-8000-000000000001/track/stream',
      )
      .expect(401);
  });
});