// REST API + static file server.
import type { IncomingMessage, ServerResponse } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, resolve } from 'node:path';
import { sha, type Auth } from './auth';
import type { GameService } from './game';
import { HttpError, bad, notFound, unauthorized } from './errors';
import { ValidationError } from '../shared/validate';
import { createDemoCampaign } from './seed';
import type { UserInfo } from '../shared/protocol';

const MIME: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.map': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json' };
const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY',
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' data: blob:; connect-src 'self' ws: wss:; frame-ancestors 'none'",
};

type Handler = (ctx: { req: IncomingMessage; user: UserInfo | null; token: string | null; params: Record<string, string>; body: any; query: URLSearchParams; ip: string }) => any;
interface Route { method: string; re: RegExp; keys: string[]; auth: boolean; h: Handler }

export function createApi(auth: Auth, game: GameService, publicDir: string) {
  const routes: Route[] = [];
  const add = (method: string, path: string, h: Handler, needAuth = true) => {
    const keys: string[] = []; const re = new RegExp('^' + path.replace(/:(\w+)/g, (_, k) => { keys.push(k); return '([^/]+)'; }) + '$');
    routes.push({ method, re, keys, auth: needAuth, h });
  };
  const U = (u: UserInfo | null) => u!;

  // ---- accounts
  add('POST', '/api/register', ({ body, ip }) => { auth.throttle(`reg:${ip}`); return auth.register(body.username, body.password, body.displayName); }, false);
  add('POST', '/api/login', ({ body, ip }) => { if (typeof body.username !== 'string' || body.username.length > 64) throw bad('Invalid username'); auth.throttle(`login:${ip}`); auth.throttle(`login:${body.username.toLowerCase()}`); return auth.login(body.username, body.password); }, false);
  add('POST', '/api/logout', ({ token }) => { if (token) { auth.logout(token); game.revokeSessions(sha(token)); } return { ok: true }; });
  add('GET', '/api/me', ({ user }) => ({ user }));
  // ---- campaigns
  add('GET', '/api/campaigns', ({ user }) => game.listCampaigns(U(user)));
  add('POST', '/api/campaigns', ({ user, body }) => game.createCampaign(U(user), body.name));
  add('POST', '/api/campaigns/demo', ({ user, ip }) => { auth.throttle(`demo:${ip}`); auth.throttle(`demou:${U(user).id}`); return { id: createDemoCampaign(game, U(user)).campaignId }; });
  add('POST', '/api/campaigns/join', ({ user, body, ip }) => { auth.throttle(`join:${ip}`); auth.throttle(`joinu:${U(user).id}`); return game.joinByCode(U(user), body.code); });
  add('GET', '/api/campaigns/:cid', ({ user, params }) => game.campaignDetail(U(user), params.cid));
  add('PATCH', '/api/campaigns/:cid', ({ user, params, body }) => { game.updateCampaign(U(user), params.cid, body); return game.campaignDetail(U(user), params.cid); });
  add('DELETE', '/api/campaigns/:cid', ({ user, params }) => { game.deleteCampaign(U(user), params.cid); return { ok: true }; });
  add('PATCH', '/api/campaigns/:cid/members/:uid', ({ user, params, body }) => { game.setMemberRole(U(user), params.cid, params.uid, body.role); return { ok: true }; });
  add('DELETE', '/api/campaigns/:cid/members/:uid', ({ user, params }) => { game.setMemberRole(U(user), params.cid, params.uid, null); return { ok: true }; });
  // ---- assets
  add('GET', '/api/campaigns/:cid/assets', ({ user, params, query }) => game.listAssets(U(user), params.cid, { kind: query.get('kind') || undefined, search: query.get('q') || undefined, folder: query.get('folder') || undefined, tag: query.get('tag') || undefined }));
  add('POST', '/api/campaigns/:cid/assets', ({ user, params, body }) => game.createAsset(U(user), params.cid, body));
  add('POST', '/api/campaigns/:cid/assets/import', ({ user, params, body }) => game.importAssets(U(user), params.cid, body.assets));
  add('PUT', '/api/campaigns/:cid/assets/:aid', ({ user, params, body }) => game.updateAsset(U(user), params.cid, params.aid, body));
  add('POST', '/api/campaigns/:cid/assets/:aid/duplicate', ({ user, params }) => game.duplicateAsset(U(user), params.cid, params.aid));
  add('DELETE', '/api/campaigns/:cid/assets/:aid', ({ user, params }) => game.deleteAsset(U(user), params.cid, params.aid));
  add('GET', '/api/campaigns/:cid/templates', ({ user, params }) => game.listTemplates(user!, params.cid));
  // ---- characters
  add('GET', '/api/campaigns/:cid/characters', ({ user, params }) => game.listCharacters(U(user), params.cid));
  add('POST', '/api/campaigns/:cid/characters', ({ user, params, body }) => game.createCharacter(U(user), params.cid, body));
  add('PUT', '/api/campaigns/:cid/characters/:id', ({ user, params, body }) => game.updateCharacter(U(user), params.cid, params.id, body));
  add('DELETE', '/api/campaigns/:cid/characters/:id', ({ user, params }) => { game.deleteCharacter(U(user), params.cid, params.id); return { ok: true }; });
  add('POST', '/api/campaigns/:cid/characters/:id/care', ({ user, params, body }) => game.characterCare(U(user), params.cid, params.id, body));
  // ---- worlds
  add('POST', '/api/campaigns/:cid/worlds', ({ user, params, body }) => game.createWorld(U(user), params.cid, body));
  add('PATCH', '/api/campaigns/:cid/worlds/:wid', ({ user, params, body }) => { game.renameWorld(U(user), params.cid, params.wid, body.name); return { ok: true }; });
  add('DELETE', '/api/campaigns/:cid/worlds/:wid', ({ user, params }) => { game.deleteWorld(U(user), params.cid, params.wid); return { ok: true }; });
  add('GET', '/api/campaigns/:cid/worlds/:wid/turns', ({ user, params }) => game.turnHistory(U(user), params.cid, params.wid));
  add('GET', '/api/health', () => ({ ok: true }), false);

  const root = resolve(publicDir);

  async function serveStatic(req: IncomingMessage, res: ServerResponse, pathname: string) {
    let p = normalize(decodeURIComponent(pathname)).replace(/^([/\\])+/, '');
    if (!p || p.endsWith('/')) p += 'index.html';
    let file = resolve(join(root, p));
    if (!file.startsWith(root)) { res.writeHead(403); res.end(); return; }
    try { const st = await stat(file); if (!st.isFile()) throw 0; } catch { file = join(root, 'index.html'); } // SPA fallback
    const data = await readFile(file);
    res.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type': MIME[extname(file)] || 'application/octet-stream', 'Cache-Control': extname(file) === '.html' ? 'no-cache' : 'public, max-age=60' });
    res.end(data);
  }

  return async function handle(req: IncomingMessage, res: ServerResponse) {
    const url = new URL(req.url || '/', 'http://localhost');
    if (!url.pathname.startsWith('/api/')) return serveStatic(req, res, url.pathname).catch(() => { res.writeHead(500); res.end(); });
    const send = (status: number, body: any) => { res.writeHead(status, { ...SECURITY_HEADERS, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(body)); };
    try {
      const route = routes.find((r) => r.method === req.method && r.re.test(url.pathname));
      if (!route) throw notFound('No such API endpoint');
      const m = url.pathname.match(route.re)!; const params: Record<string, string> = {}; route.keys.forEach((k, i) => (params[k] = decodeURIComponent(m[i + 1])));
      const authz = req.headers.authorization || ''; const token = authz.startsWith('Bearer ') ? authz.slice(7) : null;
      const user = auth.userForToken(token);
      if (route.auth && !user) throw unauthorized();
      let body: any = {};
      if (req.method !== 'GET' && req.method !== 'DELETE') body = await readJson(req);
      const ip = (req.socket.remoteAddress || 'unknown');
      const out = await route.h({ req, user, token, params, body, query: url.searchParams, ip });
      send(200, out ?? { ok: true });
    } catch (e: any) {
      if (e instanceof HttpError) send(e.status, { error: e.message });
      else if (e instanceof ValidationError) send(400, { error: e.message });
      else { console.error(e); send(500, { error: 'Internal server error' }); }
    }
  };
}

function readJson(req: IncomingMessage): Promise<any> {
  return new Promise((resolveP, reject) => {
    let size = 0; const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => { size += c.length; if (size > 4_000_000) { reject(bad('Request too large')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { if (!chunks.length) return resolveP({}); try { resolveP(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch { reject(bad('Invalid JSON')); } });
    req.on('error', reject);
  });
}
