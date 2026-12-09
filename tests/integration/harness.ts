import WebSocket from 'ws';
import { startServer, type ServerHandle } from '../../src/server/main';
import type { CampaignView } from '../../src/shared/protocol';

export async function boot(opts: { dbPath?: string; demo?: boolean } = {}): Promise<ServerHandle> {
  return startServer({ dbPath: opts.dbPath ?? ':memory:', demo: opts.demo ?? true, publicDir: '/tmp' });
}

export async function api(h: ServerHandle, method: string, path: string, token?: string, body?: any): Promise<{ status: number; data: any }> {
  const r = await fetch(h.url + path, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, data: await r.json() };
}
export async function login(h: ServerHandle, username: string, password: string): Promise<string> {
  const r = await api(h, 'POST', '/api/login', undefined, { username, password }); if (r.status !== 200) throw new Error(r.data.error); return r.data.token;
}

export class TestClient {
  ws!: WebSocket; view: CampaignView | null = null; content: any = null; playbacks: any[] = []; errors: string[] = []; notices: string[] = [];
  private pending = new Map<string, (m: any) => void>(); private waiters: { pred: (v: CampaignView) => boolean; res: (v: CampaignView) => void }[] = []; private n = 0;
  constructor(public h: ServerHandle, public token: string) {}
  async connect(): Promise<this> {
    this.ws = new WebSocket(this.h.url.replace('http', 'ws') + '/ws');
    await new Promise<void>((res, rej) => { this.ws.once('open', () => res()); this.ws.once('error', rej); });
    this.ws.on('message', (raw) => this.onMsg(JSON.parse(String(raw))));
    const authed = new Promise<void>((res) => { const f = (raw: any) => { if (JSON.parse(String(raw)).t === 'authed') { this.ws.off('message', f); res(); } }; this.ws.on('message', f); });
    this.ws.send(JSON.stringify({ t: 'auth', token: this.token })); await authed; return this;
  }
  onMsg(m: any) {
    if (m.t === 'view') { if (m.view.content) this.content = m.view.content; this.view = { ...m.view, content: this.content }; for (const w of [...this.waiters]) if (w.pred(this.view!)) { this.waiters.splice(this.waiters.indexOf(w), 1); w.res(this.view!); } }
    else if (m.t === 'res') { this.pending.get(m.id)?.(m); this.pending.delete(m.id); }
    else if (m.t === 'playback') this.playbacks.push(m);
    else if (m.t === 'err') this.errors.push(m.error);
    else if (m.t === 'notice') this.notices.push(m.text);
  }
  async sub(campaignId: string, worldId?: string) { this.ws.send(JSON.stringify({ t: 'sub', campaignId, worldId })); return this.waitView((v) => v.campaign.id === campaignId); }
  waitView(pred: (v: CampaignView) => boolean, ms = 8000): Promise<CampaignView> {
    if (this.view && pred(this.view)) return Promise.resolve(this.view);
    return new Promise((res, rej) => { const t = setTimeout(() => rej(new Error('timeout waiting for view')), ms); this.waiters.push({ pred, res: (v) => { clearTimeout(t); res(v); } }); });
  }
  cmd(cmd: any): Promise<{ ok: boolean; data?: any; error?: string }> {
    const id = String(++this.n); this.ws.send(JSON.stringify({ t: 'cmd', id, cmd }));
    return new Promise((res) => this.pending.set(id, res));
  }
  async ok(cmd: any) { const r = await this.cmd(cmd); if (!r.ok) throw new Error(`${cmd.type}: ${r.error}`); return r.data; }
  close() { this.ws.close(); }
}

export async function demoSetup(h: ServerHandle) {
  const [dmT, aliceT, bobT] = await Promise.all([login(h, 'dm', 'dungeon-master'), login(h, 'alice', 'player-alice'), login(h, 'bob', 'player-bob')]);
  const camps = (await api(h, 'GET', '/api/campaigns', dmT)).data; const cid = camps[0].id;
  const dm = await new TestClient(h, dmT).connect(); const alice = await new TestClient(h, aliceT).connect(); const bob = await new TestClient(h, bobT).connect();
  await dm.sub(cid); await alice.sub(cid); await bob.sub(cid);
  // Make sure every client has seen everyone come online before tests start reasoning about views.
  for (const c of [dm, alice, bob]) await c.waitView((v) => v.members.every((m) => m.online));
  const wid = dm.view!.activeWorldId!;
  const chars = dm.view!.characters; const ana = chars.find((c) => c.name === 'Ana Vey')!; const bram = chars.find((c) => c.name === 'Bram Holt')!;
  return { cid, wid, dm, alice, bob, ana, bram, tokens: { dm: dmT, alice: aliceT, bob: bobT } };
}
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Poll until a condition holds (robust replacement for fixed sleeps under CPU contention). */
export async function until(fn: () => any, ms = 8000, step = 20): Promise<void> {
  const t0 = Date.now(); while (!fn()) { if (Date.now() - t0 > ms) throw new Error('timeout waiting for condition'); await sleep(step); }
}
