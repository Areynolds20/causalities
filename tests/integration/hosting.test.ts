// Hosting support: per-user demo campaigns and WebSockets behind reverse proxies (Codespaces, Render).
import { afterEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { api, boot, until } from './harness';
import type { ServerHandle } from '../../src/server/main';

let h: ServerHandle | null = null;
afterEach(async () => { if (h) await h.close(); h = null; });

describe('hosted servers', () => {
  it('any user can create the demo campaign; heroes start unassigned for the DM to hand out', async () => {
    h = await boot({ demo: false });
    const t = (await api(h, 'POST', '/api/register', undefined, { username: 'gm1', password: 'password-gm1' })).data.token;
    const r = await api(h, 'POST', '/api/campaigns/demo', t, {}); expect(r.status).toBe(200);
    const det = (await api(h, 'GET', `/api/campaigns/${r.data.id}`, t)).data;
    expect(det.role).toBe('dm'); expect(det.worlds.map((w: any) => w.name)).toEqual(expect.arrayContaining(['Brawl at the Brass Lantern', 'Barrel testing range']));
    const chars = (await api(h, 'GET', `/api/campaigns/${r.data.id}/characters`, t)).data;
    expect(chars.map((c: any) => c.name).sort()).toEqual(['Ana Vey', 'Bram Holt', 'Cora Lin', 'Ilya Marsh']);
    expect(chars.every((c: any) => c.controllerUserId === null)).toBe(true);
    expect((await api(h, 'GET', `/api/campaigns/${r.data.id}/assets?kind=object`, t)).data.some((a: any) => a.key === 'lantern')).toBe(true);
    expect((await api(h, 'POST', '/api/campaigns/demo', undefined, {})).status).toBe(401);
  });

  it('WebSockets work behind a proxy that forwards the public host, and foreign origins are still refused', async () => {
    h = await boot({ demo: false });
    const url = h.url.replace('http', 'ws') + '/ws';
    const open = (headers: Record<string, string>) => new Promise<number>((res) => {
      const ws = new WebSocket(url, { headers }); let opened = false;
      ws.on('open', () => { opened = true; setTimeout(() => { res(ws.readyState); ws.close(); }, 150); });
      ws.on('close', (code) => { if (!opened) res(-1); else res(code === 1008 ? -2 : WebSocket.OPEN); });
      ws.on('error', () => res(-1));
    });
    expect(await open({ Origin: 'https://abc-3000.app.github.dev', 'X-Forwarded-Host': 'abc-3000.app.github.dev' })).toBe(WebSocket.OPEN);
    const evil = await open({ Origin: 'https://evil.example' }); expect(evil).not.toBe(WebSocket.OPEN);
    void until;
  });
});
