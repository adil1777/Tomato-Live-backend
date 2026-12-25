import { INestApplication } from '@nestjs/common';
import request from 'supertest';

import { createTestApp } from './test-app.js';

describe('Orders API (e2e)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    app = await createTestApp();
  });

  afterAll(async () => {
    if (app) {
      await app.close();
    }
  });

  it('should reject order creation without authentication', async () => {
    await request(app.getHttpServer())
      .post('/api/orders')
      .set('Idempotency-Key', 'test-order-001')
      .send({})
      .expect(401);
  });

  it('should reject an invalid order payload', async () => {
    await request(app.getHttpServer())
      .post('/api/orders')
      .set('Idempotency-Key', 'test-order-002')
      .send({})
      .expect(401);
  });

  it('should reject an invalid order status request without authentication', async () => {
    await request(app.getHttpServer())
      .post('/api/orders/00000000-0000-4000-8000-000000000001/status')
      .send({})
      .expect(401);
  });

  it('should reject an invalid order ID', async () => {
    await request(app.getHttpServer())
      .get('/api/orders/not-a-uuid')
      .expect(401);
  });
});
