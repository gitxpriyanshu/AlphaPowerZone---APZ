import { test } from 'node:test';
import assert from 'node:assert/strict';
import './helpers.js'; // safe test environment
import { Prisma } from '@prisma/client';
import { errorMiddleware } from '../src/middlewares/error.middleware.js';
import { ApiError } from '../src/utils/ApiError.js';

const run = (err: unknown) => {
  let status = 0;
  let body: any;
  const res: any = { status: (s: number) => ((status = s), res), json: (b: unknown) => ((body = b), res) };
  errorMiddleware(err, { method: 'GET', originalUrl: '/x?token=1' } as any, res, () => {});
  return { status, body };
};
const prismaErr = (code: string) => new Prisma.PrismaClientKnownRequestError('boom', { code, clientVersion: '5.22.0' });

test('database outages are a 503 (try again), not a customer mistake', () => {
  for (const code of ['P1001', 'P1017', 'P2024', 'P2034']) assert.equal(run(prismaErr(code)).status, 503, code);
  assert.equal(run(new Prisma.PrismaClientInitializationError("Can't reach database server", '5.22.0')).status, 503);
});

test('bad input from Prisma stays a 4xx', () => {
  assert.equal(run(prismaErr('P2002')).status, 409);
  assert.equal(run(prismaErr('P2025')).status, 404);
  assert.equal(run(prismaErr('P2003')).status, 400);
  assert.equal(run(prismaErr('P2023')).status, 400);
});

test('our own errors keep their status and message', () => {
  const r = run(new ApiError(422, 'Pincode not serviceable'));
  assert.equal(r.status, 422);
  assert.equal(r.body.message, 'Pincode not serviceable');
});
