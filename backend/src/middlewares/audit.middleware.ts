import { Request, Response, NextFunction } from 'express';
import prisma from '../config/database.js';

/**
 * Activity log: every successful admin change (POST/PUT/PATCH/DELETE made with an admin token)
 * is written to AuditLog after the response is sent. Passwords, tokens and image data are
 * never stored. Logging can't break the request: failures are only printed.
 */

const SECRET_KEYS = /pass(word)?|secret|token|otp|code$|authorization|images?$|logo|signature/i;

const scrub = (value: unknown, depth = 0): unknown => {
  if (depth > 4) return '…';
  if (Array.isArray(value)) return value.slice(0, 20).map((v) => scrub(v, depth + 1));
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, SECRET_KEYS.test(k) ? '[hidden]' : scrub(v, depth + 1)])
    );
  }
  if (typeof value === 'string') return value.startsWith('data:') ? '[file]' : value.slice(0, 300);
  return value;
};

export const auditLog = (entry: {
  actorId?: string | null;
  actorEmail: string;
  actorRole?: string | null;
  action: string;
  entityId?: string | null;
  details?: unknown;
  ip?: string | null;
}) =>
  prisma.auditLog
    .create({
      data: {
        actorId: entry.actorId ?? null,
        actorEmail: entry.actorEmail.slice(0, 200),
        actorRole: entry.actorRole ?? null,
        action: entry.action.slice(0, 120),
        entityId: entry.entityId?.slice(0, 64) ?? null,
        details: entry.details === undefined ? undefined : (JSON.parse(JSON.stringify(scrub(entry.details)).slice(0, 4000) || 'null') as any),
        ip: entry.ip?.slice(0, 64) ?? null,
      },
    })
    .catch((e) => console.error('[audit] write failed', e?.message));

export const auditAdminChanges = (req: Request, res: Response, next: NextFunction) => {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return next();
  res.on('finish', () => {
    const admin = req.owner;
    if (!admin?.id || res.statusCode >= 400 || res.locals.skipAudit) return;
    // e.g. "PUT /products/:id" (ids in the URL are replaced so the same action groups together)
    const raw = req.originalUrl.split('?')[0].replace(/^\/api\/v\d+/, '');
    const ids = raw.match(/\b(c[a-z0-9]{20,30})\b/g) || [];
    const path = raw.replace(/\bc[a-z0-9]{20,30}\b/g, ':id');
    let details: unknown = res.locals.auditDetails;
    if (details === undefined) try {
      details = JSON.parse(JSON.stringify(scrub(req.body ?? {})).slice(0, 4000));
    } catch {
      details = { note: 'body too large to log' };
    }
    void auditLog({
      actorId: admin.id,
      actorEmail: admin.email || 'unknown',
      actorRole: admin.role,
      action: `${req.method} ${path}`,
      entityId: ids[0] || null,
      details,
      ip: req.ip,
    });
  });
  next();
};
