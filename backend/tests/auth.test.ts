import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { start, stop, api, customer } from './helpers.js';

before(start);
after(stop);

test('register returns a token and never the password', async () => {
  const r = await api('POST', '/api/v1/auth/register', { body: { name: 'Asha', email: 'asha@apz.test', password: 'Passw0rd!long' } });
  assert.equal(r.status, 201);
  assert.ok(r.body.data.token);
  assert.ok(!JSON.stringify(r.body).includes('Passw0rd'));
  assert.equal(r.body.data.user.password, undefined);
});

test('the same email cannot register twice', async () => {
  const r = await api('POST', '/api/v1/auth/register', { body: { name: 'Asha', email: 'ASHA@apz.test', password: 'Passw0rd!long' } });
  assert.ok([400, 409].includes(r.status), `got ${r.status}`);
});

test('short passwords and bad emails are rejected', async () => {
  assert.equal((await api('POST', '/api/v1/auth/register', { body: { name: 'Bo', email: 'bo@apz.test', password: 'short' } })).status, 400);
  assert.equal((await api('POST', '/api/v1/auth/register', { body: { name: 'Bo', email: 'not-an-email', password: 'Passw0rd!long' } })).status, 400);
});

test('login works with the right password and fails with the wrong one', async () => {
  const ok = await api('POST', '/api/v1/auth/login', { body: { email: 'asha@apz.test', password: 'Passw0rd!long' } });
  assert.equal(ok.status, 200);
  assert.ok(ok.body.data.token);
  const bad = await api('POST', '/api/v1/auth/login', { body: { email: 'asha@apz.test', password: 'wrong-password' } });
  assert.equal(bad.status, 401);
});

test('profile needs a valid token', async () => {
  const { token } = await customer();
  assert.equal((await api('GET', '/api/v1/auth/me', { token })).status, 200);
  assert.equal((await api('GET', '/api/v1/auth/me')).status, 401);
  assert.equal((await api('GET', '/api/v1/auth/me', { token: 'not-a-jwt' })).status, 401);
});

test('a staff token cannot be used as a customer token', async () => {
  const { staff } = await import('./helpers.js');
  const { token } = await staff('MANAGER');
  assert.equal((await api('GET', '/api/v1/auth/me', { token })).status, 401);
});

test('password guessing on one email is stopped after 10 tries', async () => {
  const statuses: number[] = [];
  for (let i = 0; i < 11; i++) {
    statuses.push((await api('POST', '/api/v1/auth/login', { body: { email: 'victim@apz.test', password: `guess-${i}` } })).status);
  }
  assert.equal(statuses[9], 401);
  assert.equal(statuses[10], 429);
});
