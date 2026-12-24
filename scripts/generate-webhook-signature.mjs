import { createHmac } from 'node:crypto';

const secret = 'whsec_aiopen_r2_test';

const payload = {
  id: 'event-test-001',
  type: 'payment.succeeded',
  data: {
    order_id: process.argv[2],
    amount: Number(process.argv[3]),
  },
};

const rawBody = JSON.stringify(payload);
const timestamp = Math.floor(Date.now() / 1000);

const signature = createHmac('sha256', secret)
  .update(`${timestamp}.${rawBody}`)
  .digest('hex');

console.log('Request body:');
console.log(rawBody);

console.log('\nX-Signature:');
console.log(`t=${timestamp},v1=${signature}`);