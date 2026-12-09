// SQLite persistence (node:sqlite). All access is synchronous, which keeps command handling atomic.
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

const SCHEMA = `
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE COLLATE NOCASE, display_name TEXT NOT NULL,
  pass_hash TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS campaigns (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, owner_id TEXT NOT NULL REFERENCES users(id), join_code TEXT NOT NULL UNIQUE,
  settings TEXT NOT NULL, active_world_id TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS campaign_members (
  campaign_id TEXT NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('dm','player')), joined_at INTEGER NOT NULL, PRIMARY KEY (campaign_id, user_id));
CREATE TABLE IF NOT EXISTS assets (
  id TEXT PRIMARY KEY, campaign_id TEXT NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE, kind TEXT NOT NULL, key TEXT NOT NULL, category TEXT NOT NULL,
  name TEXT NOT NULL, folder TEXT NOT NULL DEFAULT '', tags TEXT NOT NULL DEFAULT '[]', data TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS assets_campaign ON assets(campaign_id, kind);
CREATE UNIQUE INDEX IF NOT EXISTS assets_key ON assets(campaign_id, kind, key);
CREATE TABLE IF NOT EXISTS characters (
  id TEXT PRIMARY KEY, campaign_id TEXT NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE, name TEXT NOT NULL,
  controller_user_id TEXT REFERENCES users(id) ON DELETE SET NULL, sheet TEXT NOT NULL, state TEXT NOT NULL, world_id TEXT,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS worlds (
  id TEXT PRIMARY KEY, campaign_id TEXT NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE, kind TEXT NOT NULL CHECK (kind IN ('encounter','sandbox')),
  name TEXT NOT NULL, state TEXT NOT NULL, session TEXT NOT NULL, initial_state TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS turns (
  id TEXT PRIMARY KEY, world_id TEXT NOT NULL REFERENCES worlds(id) ON DELETE CASCADE, turn INTEGER NOT NULL,
  start_state TEXT NOT NULL, end_state TEXT NOT NULL, orders TEXT NOT NULL, interventions TEXT NOT NULL, events TEXT NOT NULL,
  frames TEXT NOT NULL, revealed INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, UNIQUE(world_id, turn));
`;

export class Db {
  db: DatabaseSync;
  constructor(path: string) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec(SCHEMA);
    this.db.prepare(`INSERT OR IGNORE INTO meta(key, value) VALUES ('schema_version', '1')`).run();
  }
  all<T = any>(sql: string, ...p: any[]): T[] { return this.db.prepare(sql).all(...p) as T[]; }
  get<T = any>(sql: string, ...p: any[]): T | undefined { return this.db.prepare(sql).get(...p) as T | undefined; }
  run(sql: string, ...p: any[]) { return this.db.prepare(sql).run(...p); }
  tx<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try { const r = fn(); this.db.exec('COMMIT'); return r; } catch (e) { this.db.exec('ROLLBACK'); throw e; }
  }
  close() { this.db.close(); }
}

export const now = () => Date.now();
export const J = (x: any) => JSON.stringify(x);
export const P = <T = any>(s: string | null | undefined, fallback: T = null as any): T => { if (s == null) return fallback; try { return JSON.parse(s); } catch { return fallback; } };
