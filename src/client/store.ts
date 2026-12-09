// Minimal global store (useSyncExternalStore) + REST helper + resilient WebSocket client.
import { useSyncExternalStore } from 'react';
import type { CampaignView, ClientMsg, Command, PlaybackMsg, ServerMsg, UserInfo } from '../shared/protocol';
import type { Content } from '../shared/types';

export interface Toast { id: number; text: string; kind?: 'error' | 'ok' | 'info' }
export interface AppState {
  token: string | null; user: UserInfo | null; route: { name: 'login' } | { name: 'lobby' } | { name: 'campaign'; id: string };
  view: CampaignView | null; content: Content | null; net: 'offline' | 'connecting' | 'online';
  playback: PlaybackMsg | null; toasts: Toast[];
}
let state: AppState = {
  token: localStorage.getItem('caus.token'), user: null, route: { name: 'login' }, view: null, content: null, net: 'offline', playback: null, toasts: [],
};
const subs = new Set<() => void>();
export const getState = () => state;
export function setState(p: Partial<AppState> | ((s: AppState) => Partial<AppState>)) {
  state = { ...state, ...(typeof p === 'function' ? p(state) : p) }; subs.forEach((f) => f());
}
export function useStore<T>(sel: (s: AppState) => T): T { return useSyncExternalStore((cb) => { subs.add(cb); return () => subs.delete(cb); }, () => sel(state)); }

let toastN = 0;
export function toast(text: string, kind: Toast['kind'] = 'info') {
  const id = ++toastN; setState((s) => ({ toasts: [...s.toasts, { id, text, kind }] }));
  setTimeout(() => setState((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })), kind === 'error' ? 6000 : 3500);
}

export async function api<T = any>(method: string, path: string, body?: any): Promise<T> {
  const r = await fetch(path, { method, headers: { 'content-type': 'application/json', ...(state.token ? { authorization: `Bearer ${state.token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const data = await r.json().catch(() => ({}));
  if (r.status === 401 && path !== '/api/login') { logoutLocal(); throw new Error('Session expired, please log in again'); }
  if (!r.ok) throw new Error(data.error || `Request failed (${r.status})`);
  return data;
}
export function setToken(token: string | null, user: UserInfo | null) {
  if (token) localStorage.setItem('caus.token', token); else localStorage.removeItem('caus.token');
  setState({ token, user });
}
export function logoutLocal() { net.close(); setToken(null, null); setState({ route: { name: 'login' }, view: null, content: null }); history.replaceState(null, '', '/'); }

export function go(route: AppState['route']) {
  setState({ route, view: route.name === 'campaign' ? state.view : null, playback: null });
  const url = route.name === 'campaign' ? `/c/${route.id}` : '/';
  if (location.pathname !== url) history.pushState(null, '', url + location.search);
  if (route.name === 'campaign') net.subscribe(route.id); else net.unsubscribe();
}

// ---------------------------------------------------------------- WebSocket client with reconnect
class Net {
  ws: WebSocket | null = null; private n = 0; private pending = new Map<string, (m: any) => void>(); private retry = 0; private closed = true;
  campaignId: string | null = null; focusWorldId: string | null = null; private pingT: any = null;
  listeners = new Set<(m: ServerMsg) => void>();
  connect() {
    if (!state.token) return; this.closed = false;
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) return;
    setState({ net: 'connecting' });
    const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`); this.ws = ws;
    ws.onopen = () => { this.raw({ t: 'auth', token: state.token! }); };
    ws.onmessage = (ev) => this.onMsg(JSON.parse(ev.data));
    ws.onclose = () => {
      setState({ net: 'offline' }); clearInterval(this.pingT);
      for (const [, f] of this.pending) f({ ok: false, error: 'Connection lost' }); this.pending.clear();
      if (!this.closed) { const d = Math.min(8000, 400 * 2 ** this.retry++); setTimeout(() => this.connect(), d); }
    };
  }
  close() { this.closed = true; this.campaignId = null; this.ws?.close(); this.ws = null; }
  private raw(m: ClientMsg) { if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(m)); }
  private onMsg(m: ServerMsg) {
    if (m.t === 'authed') {
      this.retry = 0; setState({ net: 'online', user: m.user });
      if (this.campaignId) this.raw({ t: 'sub', campaignId: this.campaignId, worldId: this.focusWorldId || undefined });
      this.pingT = setInterval(() => this.raw({ t: 'ping' }), 20000);
    } else if (m.t === 'view') {
      if (m.view.campaign.id !== this.campaignId) return;
      const content = m.view.content || state.content; this.focusWorldId = m.view.focusWorldId;
      setState({ view: { ...m.view, content: content! }, content });
    } else if (m.t === 'res') { this.pending.get(m.id)?.(m); this.pending.delete(m.id); }
    else if (m.t === 'err') { if (m.error === 'auth failed') logoutLocal(); else toast(m.error, 'error'); }
    else if (m.t === 'notice') { toast(m.text, m.level === 'warn' ? 'error' : 'info'); if (/removed|deleted/i.test(m.text)) go({ name: 'lobby' }); }
    this.listeners.forEach((f) => f(m));
  }
  subscribe(cid: string) { this.campaignId = cid; this.focusWorldId = null; setState({ view: null, content: null }); this.connect(); this.raw({ t: 'sub', campaignId: cid }); }
  unsubscribe() { this.campaignId = null; this.raw({ t: 'unsub' }); }
  cmd<T = any>(cmd: Command): Promise<T> {
    const id = String(++this.n);
    return new Promise((res, rej) => {
      if (this.ws?.readyState !== WebSocket.OPEN) return rej(new Error('Not connected — reconnecting…'));
      this.pending.set(id, (m) => (m.ok ? res(m.data) : rej(new Error(m.error))));
      this.raw({ t: 'cmd', id, cmd });
    });
  }
}
export const net = new Net();
net.listeners.add((m) => { if (m.t === 'playback' && m.worldId === state.view?.focusWorldId) setState({ playback: m }); });

/** Run a command and surface failures as toasts. */
export async function run<T = any>(cmd: Command, okText?: string): Promise<T | undefined> {
  try { const r = await net.cmd<T>(cmd); if (okText) toast(okText, 'ok'); return r; } catch (e: any) { toast(e.message, 'error'); return undefined; }
}
export async function tryApi<T = any>(method: string, path: string, body?: any, okText?: string): Promise<T | undefined> {
  try { const r = await api<T>(method, path, body); if (okText) toast(okText, 'ok'); return r; } catch (e: any) { toast(e.message, 'error'); return undefined; }
}
export const uid = () => Math.random().toString(36).slice(2) + Date.now().toString(36);
