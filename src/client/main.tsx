import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { api, go, net, setState, setToken, toast, tryApi, useStore } from './store';
import { CampaignScreen } from './components/CampaignScreen';

function Toasts() {
  const toasts = useStore((s) => s.toasts);
  return <div className="toasts" role="status">{toasts.map((t) => <div key={t.id} className={`toast ${t.kind || ''}`}>{t.text}</div>)}</div>;
}

function Login() {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [f, setF] = useState({ username: '', password: '', displayName: '' }); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setErr(''); setBusy(true);
    try { const r = await api(mode === 'login' ? 'POST' : 'POST', mode === 'login' ? '/api/login' : '/api/register', f); setToken(r.token, r.user); afterLogin(); }
    catch (x: any) { setErr(x.message); } finally { setBusy(false); }
  };
  return (
    <div className="center-screen">
      <div className="col" style={{ alignItems: 'center', gap: 18 }}>
        <div className="brand">CAUSALITIES<small>simulate causes, not outcomes</small></div>
        <form className="card auth-card col" onSubmit={submit}>
          <div className="tabs"><button type="button" className={mode === 'login' ? 'active' : ''} onClick={() => setMode('login')}>Log in</button><button type="button" className={mode === 'register' ? 'active' : ''} onClick={() => setMode('register')}>Create account</button></div>
          <label>Username<input name="username" autoComplete="username" value={f.username} onChange={(e) => setF({ ...f, username: e.target.value })} /></label>
          {mode === 'register' && <label>Display name<input name="displayName" value={f.displayName} onChange={(e) => setF({ ...f, displayName: e.target.value })} /></label>}
          <label>Password<input name="password" type="password" autoComplete={mode === 'login' ? 'current-password' : 'new-password'} value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} /></label>
          {err && <div className="err small">{err}</div>}
          <button className="primary" disabled={busy || !f.username || !f.password}>{mode === 'login' ? 'Log in' : 'Create account'}</button>
          <div className="muted small">Demo accounts (when seeded): <span className="mono">dm / dungeon-master</span>, <span className="mono">alice / player-alice</span>, <span className="mono">bob / player-bob</span></div>
        </form>
      </div>
    </div>
  );
}

function afterLogin() {
  const params = new URLSearchParams(location.search); const join = params.get('join'); const m = location.pathname.match(/^\/c\/([\w-]+)/);
  if (join) {
    tryApi('POST', '/api/campaigns/join', { code: join }).then((r) => { history.replaceState(null, '', '/'); if (r) { toast('Joined campaign', 'ok'); go({ name: 'campaign', id: r.id }); } else go({ name: 'lobby' }); });
  } else if (m) go({ name: 'campaign', id: m[1] }); else go({ name: 'lobby' });
  net.connect();
}

function Lobby() {
  const user = useStore((s) => s.user); const [list, setList] = useState<any[] | null>(null); const [name, setName] = useState(''); const [code, setCode] = useState('');
  const load = () => api('GET', '/api/campaigns').then(setList).catch((e) => toast(e.message, 'error'));
  useEffect(() => { load(); const t = setInterval(load, 10000); return () => clearInterval(t); }, []);
  return (
    <div className="center-screen" style={{ alignItems: 'start' }}>
      <div className="lobby col" style={{ gap: 16 }}>
        <div className="row between"><div className="brand" style={{ fontSize: 24 }}>CAUSALITIES</div>
          <div className="row"><span className="muted">Signed in as <b>{user?.displayName}</b></span><button onClick={async () => { await api('POST', '/api/logout').catch(() => {}); setToken(null, null); net.close(); setState({ route: { name: 'login' } }); }}>Log out</button></div></div>
        <div className="row wrap" style={{ gap: 12 }}>
          <form className="card row grow" onSubmit={async (e) => { e.preventDefault(); const r = await tryApi('POST', '/api/campaigns', { name }); if (r) go({ name: 'campaign', id: r.id }); }}>
            <input className="grow" placeholder="New campaign name" value={name} onChange={(e) => setName(e.target.value)} /><button className="primary" disabled={!name.trim()}>Create campaign</button></form>
          <form className="card row grow" onSubmit={async (e) => { e.preventDefault(); const r = await tryApi('POST', '/api/campaigns/join', { code }); if (r) go({ name: 'campaign', id: r.id }); }}>
            <input className="grow" placeholder="Join code (e.g. 7KQ2XMPA)" value={code} onChange={(e) => setCode(e.target.value.toUpperCase().trim())} maxLength={8} /><button disabled={code.length < 8}>Join</button></form>
        </div>
        <div className="card row wrap between">
          <span className="muted small">New here? Start with a ready-made tavern brawl: a map full of interactive objects, four heroes to hand out to your players, and two thugs.</span>
          <button data-testid="demo-campaign" onClick={async () => { const r = await tryApi('POST', '/api/campaigns/demo', {}, 'Demo campaign created — share its join code from the Campaign tab'); if (r) go({ name: 'campaign', id: r.id }); }}>Create demo campaign</button>
        </div>
        <h3>Your campaigns</h3>
        {list === null ? <div className="muted">Loading…</div> : list.length === 0 ? <div className="muted card">No campaigns yet. Create one, or ask your DM for a join code or link.</div> :
          <div className="campaign-list">{list.map((c) => (
            <div key={c.id} className="card campaign-tile col" onClick={() => go({ name: 'campaign', id: c.id })} role="button" tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && go({ name: 'campaign', id: c.id })}>
              <div className="row between"><b>{c.name}</b><span className={`pill ${c.role === 'dm' ? 'dm' : ''}`}>{c.role === 'dm' ? 'Dungeon Master' : 'Player'}</span></div>
              <span className="muted small">{c.members} member(s) · {c.online} online · updated {new Date(c.updatedAt).toLocaleString()}</span>
            </div>))}</div>}
      </div>
    </div>
  );
}

function App() {
  const route = useStore((s) => s.route); const token = useStore((s) => s.token); const [booted, setBooted] = useState(false);
  useEffect(() => {
    if (token) api('GET', '/api/me').then((r) => { setToken(token, r.user); afterLogin(); }).catch(() => setToken(null, null)).finally(() => setBooted(true));
    else setBooted(true);
    const onPop = () => { const m = location.pathname.match(/^\/c\/([\w-]+)/); if (getTokenSafe()) go(m ? { name: 'campaign', id: m[1] } : { name: 'lobby' }); };
    window.addEventListener('popstate', onPop); return () => window.removeEventListener('popstate', onPop);
  }, []);
  if (!booted) return <div className="center-screen muted">Loading…</div>;
  return <>{!token || route.name === 'login' ? <Login /> : route.name === 'lobby' ? <Lobby /> : <CampaignScreen key={route.id} campaignId={route.id} />}<Toasts /></>;
}
const getTokenSafe = () => localStorage.getItem('caus.token');

createRoot(document.getElementById('root')!).render(<App />);
