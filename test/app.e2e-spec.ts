
import {
  afterAll,
  beforeAll,
  describe,
  expect,
  it,
} from 'vitest';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';

import { createTestApp } from './test-app.js';

describe('AppController (e2e)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    app = await createTestApp();
  });

  afterAll(async () => {
    if (app) {
      await app.close();
    }
  });

  it('/ (GET)', async () => {
    await request(app.getHttpServer())
      .get('/api')
      .expect(200)
      .expect('Hello World!');
  });
});
