// WebSocket hub: authentication, campaign subscriptions, command dispatch, heartbeats.
import type { Server } from 'node:http';
import { WebSocketServer, type WebSocket } from 'ws';
import { sha, type Auth } from './auth';
import type { Conn, GameService } from './game';
import { HttpError } from './errors';
import { ValidationError } from '../shared/validate';
import { randomBytes } from 'node:crypto';

export function attachRealtime(server: Server, auth: Auth, game: GameService) {
  const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 2_000_000 });
  const alive = new WeakMap<WebSocket, boolean>();

  wss.on('connection', (ws, req) => {
    // Same-origin check (defence in depth: auth is a bearer token sent in a message, never a cookie).
    // Behind reverse proxies (Codespaces, Render) the public host arrives as X-Forwarded-Host.
    const origin = req.headers.origin; const hosts = [req.headers.host, ...String(req.headers['x-forwarded-host'] || '').split(',').map((h) => h.trim())].filter(Boolean);
    if (origin && hosts.length && !process.env.ALLOW_ANY_ORIGIN) {
      try { if (!hosts.includes(new URL(origin).host)) { ws.close(1008, 'origin not allowed'); return; } } catch { ws.close(1008, 'bad origin'); return; }
    }
    alive.set(ws, true); ws.on('pong', () => alive.set(ws, true));
    // Malformed frames (unmasked, oversized, bad UTF-8) surface as 'error' events; never let them crash the process.
    ws.on('error', () => { try { ws.terminate(); } catch {} });
    const conn: Conn = { id: randomBytes(6).toString('hex'), user: null, campaignId: null, focusWorldId: null, contentVersionSent: -1,
      send: (msg) => { if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg)); }, close: (code, reason) => ws.close(code, reason) };
    game.conns.add(conn);
    let msgCount = 0; const window = setInterval(() => (msgCount = 0), 1000);

    ws.on('message', (raw) => {
      if (++msgCount > 60) { conn.send({ t: 'err', error: 'Too many messages; slow down' }); return; }
      let msg: any; try { msg = JSON.parse(String(raw)); } catch { conn.send({ t: 'err', error: 'Invalid JSON' }); return; }
      try {
        switch (msg?.t) {
          case 'ping': conn.send({ t: 'pong' }); return;
          case 'auth': {
            const user = auth.userForToken(msg.token); if (!user) { conn.send({ t: 'err', error: 'auth failed' }); ws.close(4001, 'auth failed'); return; }
            conn.user = user; conn.tokenHash = sha(String(msg.token)); conn.send({ t: 'authed', user }); return;
          }
          case 'sub': {
            if (!conn.user) throw new HttpError(401, 'Authenticate first');
            const prev = conn.campaignId;
            game.requireMember(String(msg.campaignId), conn.user.id);
            conn.campaignId = String(msg.campaignId); conn.focusWorldId = msg.worldId ? String(msg.worldId) : null; conn.contentVersionSent = -1;
            game.sendView(conn);
            if (prev && prev !== conn.campaignId) game.broadcast(prev);
            game.broadcast(conn.campaignId); // presence
            const rt = game.runtime(conn.campaignId); for (const w of rt.worlds.values()) game.maybeAutoSimulate(rt, w);
            return;
          }
          case 'unsub': { const prev = conn.campaignId; conn.campaignId = null; if (prev) game.broadcast(prev); return; }
          case 'cmd': {
            const id = String(msg.id ?? '');
            try { const data = game.handleCommand(conn, msg.cmd || {}); conn.send({ t: 'res', id, ok: true, data }); }
            catch (e: any) { conn.send({ t: 'res', id, ok: false, error: errorText(e) }); }
            return;
          }
          default: conn.send({ t: 'err', error: 'Unknown message' });
        }
      } catch (e: any) { conn.send({ t: 'err', error: errorText(e) }); }
    });
    ws.on('close', () => {
      clearInterval(window); game.conns.delete(conn);
      if (conn.campaignId) game.broadcast(conn.campaignId);
    });
  });

  wss.on('error', (e) => console.error('[ws] server error', e.message));
  const hb = setInterval(() => {
    for (const ws of wss.clients) { if (!alive.get(ws)) { ws.terminate(); continue; } alive.set(ws, false); try { ws.ping(); } catch {} }
    // Sessions that expired (or were deleted) while a socket was open lose their socket too.
    for (const c of [...game.conns]) if (c.tokenHash && !auth.validHash(c.tokenHash)) { c.send({ t: 'notice', text: 'Your session has expired', level: 'warn' }); c.close?.(4001, 'session expired'); }
  }, Number(process.env.HEARTBEAT_MS) || 25_000);
  wss.on('close', () => clearInterval(hb));
  return wss;
}

function errorText(e: any): string {
  if (e instanceof HttpError || e instanceof ValidationError) return e.message;
  console.error(e); return 'Internal server error';
}
