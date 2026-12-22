import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { ObjectId } from './db.js';

export function publicUser(user) {
  return {
    id: String(user._id),
    email: user.email,
    name: user.name,
    role: user.role,
  };
}

export function signToken(user, config) {
  return jwt.sign({ sub: String(user._id), role: user.role }, config.jwtSecret, {
    expiresIn: config.jwtExpiresIn,
  });
}

export async function hashPassword(password) {
  return bcrypt.hash(password, 10);
}

export async function verifyPassword(password, hash) {
  return bcrypt.compare(password, hash);
}

function readBearer(req) {
  const header = req.headers.authorization || '';
  const m = /^Bearer\s+(.+)$/i.exec(header);
  return m ? m[1].trim() : null;
}

/** Populates req.user from the Bearer token. Rejects with 401 when invalid. */
export function authRequired({ db, config }) {
  return async function auth(req, res, next) {
    const token = readBearer(req);
    if (!token) return res.status(401).json({ error: 'Sign in to continue', code: 'NO_TOKEN' });
    try {
      const payload = jwt.verify(token, config.jwtSecret);
      if (!payload?.sub || !ObjectId.isValid(payload.sub)) throw new Error('Bad token');
      const user = await db.collection('users').findOne({ _id: new ObjectId(payload.sub) });
      if (!user) return res.status(401).json({ error: 'Account no longer exists', code: 'BAD_TOKEN' });
      req.user = publicUser(user);
      return next();
    } catch {
      return res.status(401).json({ error: 'Your session has expired. Sign in again.', code: 'BAD_TOKEN' });
    }
  };
}

/** Populates req.user when a valid token is present; never rejects. */
export function authOptional({ db, config }) {
  return async function authOpt(req, _res, next) {
    const token = readBearer(req);
    if (token) {
      try {
        const payload = jwt.verify(token, config.jwtSecret);
        if (payload?.sub && ObjectId.isValid(payload.sub)) {
          const user = await db.collection('users').findOne({ _id: new ObjectId(payload.sub) });
          if (user) req.user = publicUser(user);
        }
      } catch {
        // ignore invalid optional token
      }
    }
    return next();
  };
}

/** Server-side role check. Must run after authRequired. */
export function adminOnly(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'Sign in to continue', code: 'NO_TOKEN' });
  if (req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Admin access is required for this action', code: 'FORBIDDEN' });
  }
  return next();
}
