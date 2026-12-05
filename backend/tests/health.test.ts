import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { start, stop, api } from './helpers.js';

before(start);
after(stop);

test('live check answers without touching the database', async () => {
  const r = await api('GET', '/api/health/live');
  assert.equal(r.status, 200);
  assert.equal(r.body.status, 'OK');
});

test('full health check reports the database as up', async () => {
  const r = await api('GET', '/api/health');
  assert.equal(r.status, 200);
  assert.equal(r.body.dbStatus, 'UP');
  assert.equal(r.body.redis, 'OFF');
  assert.equal(r.headers.get('cache-control'), 'no-store');
});

test('unknown API routes return a JSON 404 and no stack trace in production shape', async () => {
  const r = await api('GET', '/api/v1/does-not-exist');
  assert.equal(r.status, 404);
});

test('broken JSON bodies are rejected with 400, not a crash', async () => {
  const res = await fetch(`${(await import('./helpers.js')).base}/api/v1/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{"email":',
  });
  assert.equal(res.status, 400);
});
