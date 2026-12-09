// Server entry point. `startServer` is also used by integration tests (in-memory DB, random port).
import { createServer, type Server } from 'node:http';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Db } from './db';
import { Auth } from './auth';
import { GameService } from './game';
import { createApi } from './http';
import { attachRealtime } from './realtime';
import { seedDemo, DEMO_USERS } from './seed';

export interface ServerHandle { server: Server; url: string; port: number; game: GameService; db: Db; auth: Auth; close(): Promise<void> }

export async function startServer(opts: { port?: number; host?: string; dbPath?: string; publicDir?: string; demo?: boolean } = {}): Promise<ServerHandle> {
  const db = new Db(opts.dbPath ?? ':memory:');
  const auth = new Auth(db); const game = new GameService(db);
  if (opts.demo) { const r = seedDemo(db, auth, game); if (r) console.log(`[causalities] demo campaign created (users: ${DEMO_USERS.map((u) => `${u.username}/${u.password}`).join(', ')})`); }
  const here = typeof __dirname !== 'undefined' ? __dirname : dirname(fileURLToPath(import.meta.url));
  const publicDir = opts.publicDir ?? join(here, 'public');
  const server = createServer(createApi(auth, game, publicDir));
  server.on('clientError', (_err, socket) => { try { socket.destroy(); } catch {} });
  const wss = attachRealtime(server, auth, game);
  await new Promise<void>((r) => server.listen(opts.port ?? 0, opts.host ?? '127.0.0.1', () => r()));
  const port = (server.address() as any).port;
  return {
    server, url: `http://${opts.host ?? '127.0.0.1'}:${port}`, port, game, db, auth,
    close: async () => { for (const c of wss.clients) c.terminate(); await new Promise<void>((r) => wss.close(() => r())); await new Promise<void>((r) => server.close(() => r())); db.close(); },
  };
}

const isMain = (() => { try { return process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url)); } catch { return false; } })();
if (isMain) {
  const arg = (k: string) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : undefined; };
  const port = Number(arg('--port') ?? process.env.PORT ?? 3000);
  const host = arg('--host') ?? process.env.HOST ?? '0.0.0.0';
  const dbPath = arg('--db') ?? process.env.DB_PATH ?? 'data/causalities.sqlite';
  const demo = process.argv.includes('--demo') || process.env.SEED_DEMO === '1';
  if (process.argv.includes('--seed-only')) {
    const db = new Db(dbPath); const r = seedDemo(db, new Auth(db), new GameService(db)); console.log(r ? 'demo seeded' : 'demo already present'); db.close();
  } else {
    startServer({ port, host, dbPath, demo }).then((h) => console.log(`[causalities] listening on http://${host === '0.0.0.0' ? 'localhost' : host}:${h.port} (db: ${dbPath})`));
  }
}
