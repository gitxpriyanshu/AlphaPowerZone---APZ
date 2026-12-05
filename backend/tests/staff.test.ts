import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { start, stop, api, staff, customer, prisma } from './helpers.js';
import bcrypt from 'bcrypt';

before(start);
after(stop);

test('the owner needs the passkey as well as the password', async () => {
  await prisma.owner.create({ data: { name: 'Owner', email: 'boss@apz.test', role: 'OWNER', password: await bcrypt.hash('Owner-Passw0rd!', 4) } });
  const noKey = await api('POST', '/api/v1/owners/signin', { body: { email: 'boss@apz.test', password: 'Owner-Passw0rd!' } });
  assert.equal(noKey.status, 401);
  const wrongKey = await api('POST', '/api/v1/owners/signin', { body: { email: 'boss@apz.test', password: 'Owner-Passw0rd!', secretKey: 'nope' } });
  assert.equal(wrongKey.status, 401);
  const ok = await api('POST', '/api/v1/owners/signin', { body: { email: 'boss@apz.test', password: 'Owner-Passw0rd!', secretKey: 'test-owner-passkey' } });
  assert.equal(ok.status, 200);
});

test('disabled staff cannot sign in', async () => {
  await prisma.owner.create({ data: { name: 'Gone', email: 'gone@apz.test', role: 'PACKER', isActive: false, password: await bcrypt.hash('Staff-Passw0rd!', 4) } });
  const r = await api('POST', '/api/v1/owners/signin', { body: { email: 'gone@apz.test', password: 'Staff-Passw0rd!' } });
  assert.equal(r.status, 401);
});

test('each role only reaches its own pages', async () => {
  const manager = await staff('MANAGER');
  const packer = await staff('PACKER');
  const owner = await staff('OWNER');

  // Reports: manager yes, packer no.
  assert.equal((await api('GET', '/api/v1/analytics/overview', { token: manager.token })).status, 200);
  assert.equal((await api('GET', '/api/v1/analytics/overview', { token: packer.token })).status, 403);
  // Staff management: owner only.
  assert.equal((await api('GET', '/api/v1/owners/staff', { token: owner.token })).status, 200);
  assert.equal((await api('GET', '/api/v1/owners/staff', { token: manager.token })).status, 403);
});

test('customers and strangers are kept out of the dashboard', async () => {
  const { token } = await customer();
  assert.equal((await api('GET', '/api/v1/analytics/overview')).status, 401);
  assert.ok([401, 403].includes((await api('GET', '/api/v1/analytics/overview', { token })).status));
});

test('staff sign-ins are written to the activity log', async () => {
  const before = await prisma.auditLog.count({ where: { action: 'login' } });
  await staff('SUPPORT');
  // the audit write is fire-and-forget
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(await prisma.auditLog.count({ where: { action: 'login' } }), before + 1);
});
