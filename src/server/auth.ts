// Accounts and sessions: scrypt password hashes, opaque bearer tokens stored as SHA-256 hashes.
import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import type { Db } from './db';
import { now } from './db';
import type { UserInfo } from '../shared/protocol';
import { ValidationError } from '../shared/validate';

const SESSION_MS = 30 * 24 * 3600 * 1000;
export const newId = (prefix: string) => `${prefix}_${randomBytes(9).toString('base64url')}`;
export const sha = (s: string) => createHash('sha256').update(s).digest('hex');

export function hashPassword(pw: string): string {
  const salt = randomBytes(16); const h = scryptSync(pw, salt, 64, { N: 16384, r: 8, p: 1 });
  return `scrypt$${salt.toString('base64')}$${h.toString('base64')}`;
}
export function verifyPassword(pw: string, stored: string): boolean {
  const [alg, s, h] = stored.split('$'); if (alg !== 'scrypt' || !s || !h) return false;
  const expected = Buffer.from(h, 'base64'); const got = scryptSync(pw, Buffer.from(s, 'base64'), expected.length, { N: 16384, r: 8, p: 1 });
  return got.length === expected.length && timingSafeEqual(got, expected);
}

export class Auth {
  private attempts = new Map<string, { n: number; reset: number }>();
  constructor(private db: Db) {}

  throttle(rawKey: string) {
    const key = String(rawKey).slice(0, 80); const t = now();
    if (this.attempts.size > 2000) for (const [k, v] of this.attempts) if (v.reset < t) this.attempts.delete(k);
    const a = this.attempts.get(key);
    if (!a || a.reset < t) { this.attempts.set(key, { n: 1, reset: t + 60_000 }); return; }
    a.n++; if (a.n > 20) throw new ValidationError('Too many attempts. Wait a minute and try again.');
  }

  register(username: string, password: string, displayName?: string): { token: string; user: UserInfo } {
    username = String(username || '').trim(); displayName = String(displayName || username).trim().slice(0, 40) || username;
    if (!/^[A-Za-z0-9_-]{2,32}$/.test(username)) throw new ValidationError('Username must be 2–32 letters, digits, _ or -');
    if (typeof password !== 'string' || password.length < 8 || password.length > 200) throw new ValidationError('Password must be at least 8 characters');
    if (this.db.get('SELECT id FROM users WHERE username = ?', username)) throw new ValidationError('That username is taken');
    const id = newId('u');
    this.db.run('INSERT INTO users(id, username, display_name, pass_hash, created_at) VALUES (?,?,?,?,?)', id, username, displayName, hashPassword(password), now());
    return { token: this.createSession(id), user: { id, username, displayName } };
  }

  login(username: string, password: string): { token: string; user: UserInfo } {
    const row = this.db.get<any>('SELECT * FROM users WHERE username = ?', String(username || '').trim());
    if (!row || !verifyPassword(String(password || ''), row.pass_hash)) throw new ValidationError('Wrong username or password');
    return { token: this.createSession(row.id), user: { id: row.id, username: row.username, displayName: row.display_name } };
  }

  createSession(userId: string): string {
    const token = randomBytes(32).toString('base64url');
    this.db.run('INSERT INTO sessions(token_hash, user_id, created_at, expires_at) VALUES (?,?,?,?)', sha(token), userId, now(), now() + SESSION_MS);
    return token;
  }
  validHash(hash: string): boolean { const r = this.db.get<any>('SELECT expires_at FROM sessions WHERE token_hash = ?', hash); return !!r && r.expires_at > now(); }
  logout(token: string) { this.db.run('DELETE FROM sessions WHERE token_hash = ?', sha(token)); }

  userForToken(token: string | undefined | null): UserInfo | null {
    if (!token || typeof token !== 'string' || token.length > 200) return null;
    const row = this.db.get<any>('SELECT u.id, u.username, u.display_name, s.expires_at FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?', sha(token));
    if (!row) return null;
    if (row.expires_at < now()) { this.logout(token); return null; }
    return { id: row.id, username: row.username, displayName: row.display_name };
  }
}
