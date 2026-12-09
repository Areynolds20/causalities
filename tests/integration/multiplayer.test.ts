import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { api, boot, demoSetup, login, sleep, TestClient, until } from './harness';
import type { ServerHandle } from '../../src/server/main';

let h: ServerHandle | null = null;
afterEach(async () => { if (h) await h.close(); h = null; });

describe('MP-1 accounts', () => {
  it('registers, logs in, rejects bad credentials and logs out', async () => {
    h = await boot({ demo: false });
    const reg = await api(h, 'POST', '/api/register', undefined, { username: 'zed', password: 'correct-horse', displayName: 'Zed' }); expect(reg.status).toBe(200);
    expect((await api(h, 'POST', '/api/register', undefined, { username: 'zed', password: 'another-pass' })).status).toBe(400);
    expect((await api(h, 'POST', '/api/register', undefined, { username: 'yo', password: 'short' })).status).toBe(400);
    expect((await api(h, 'POST', '/api/login', undefined, { username: 'zed', password: 'wrong-pass' })).status).toBe(400);
    const t = await login(h, 'zed', 'correct-horse');
    expect((await api(h, 'GET', '/api/me', t)).data.user.username).toBe('zed');
    await api(h, 'POST', '/api/logout', t);
    expect((await api(h, 'GET', '/api/me', t)).status).toBe(401);
    expect((await api(h, 'GET', '/api/me')).status).toBe(401);
  });
});

describe('MP-2 campaigns and lobbies', () => {
  it('creates a campaign, joins by code, and the DM manages members', async () => {
    h = await boot({ demo: false });
    const a = (await api(h, 'POST', '/api/register', undefined, { username: 'owner', password: 'password-1' })).data.token;
    const b = (await api(h, 'POST', '/api/register', undefined, { username: 'pl', password: 'password-2' })).data.token;
    const c = (await api(h, 'POST', '/api/campaigns', a, { name: 'Test camp' })).data;
    const det = (await api(h, 'GET', `/api/campaigns/${c.id}`, a)).data; expect(det.joinCode).toHaveLength(8);
    expect((await api(h, 'GET', `/api/campaigns/${c.id}`, b)).status).toBe(403);
    expect((await api(h, 'POST', '/api/campaigns/join', b, { code: 'NOPE0000' })).status).toBe(404);
    const j = (await api(h, 'POST', '/api/campaigns/join', b, { code: det.joinCode.toLowerCase() })).data; expect(j.role).toBe('player');
    const det2 = (await api(h, 'GET', `/api/campaigns/${c.id}`, b)).data; expect(det2.joinCode).toBeUndefined(); expect(det2.members).toHaveLength(2);
    expect((await api(h, 'PATCH', `/api/campaigns/${c.id}`, b, { name: 'hijack' })).status).toBe(403);
    const plId = det2.members.find((m: any) => m.role === 'player').userId;
    expect((await api(h, 'DELETE', `/api/campaigns/${c.id}/members/${plId}`, a)).status).toBe(200);
    expect((await api(h, 'GET', `/api/campaigns/${c.id}`, b)).status).toBe(403);
    const assets = (await api(h, 'GET', `/api/campaigns/${c.id}/assets`, a)).data; expect(assets.length).toBeGreaterThan(40);
  });
});

describe('turn flow over WebSockets', () => {
  it('MP-3 private submissions, readiness, auto-simulate, TL-8 player isolation and TL-7 approval', async () => {
    h = await boot();
    const { wid, dm, alice, bob, ana, bram } = await demoSetup(h);
    const turn = alice.view!.session!.turn;
    await alice.ok({ type: 'submitOrders', worldId: wid, turn, submissionId: 's1', orders: [{ characterId: ana.id, move: { target: { x: 10, y: 8 }, gait: 'run', stop: true }, actions: [{ actionId: 'punch', target: { x: 10.5, y: 8 }, height: 'high' }] }] });
    const bv = await bob.waitView((v) => !!v.session?.submitted[alice.view!.me.userId]);
    expect(bv.session!.all).toBeUndefined(); expect(bv.session!.mine).toBeNull();
    expect(JSON.stringify(bv)).not.toContain('"actionId":"punch"');
    const dv = await dm.waitView((v) => !!v.session?.all?.[alice.view!.me.userId]);
    expect(dv.session!.all![alice.view!.me.userId].orders[0].actions![0].actionId).toBe('punch');
    expect(dv.session!.phase).toBe('planning');
    // Bob readies with no orders → everyone ready → auto-simulate → DM review.
    await bob.ok({ type: 'setReady', worldId: wid, ready: true });
    const rev = await dm.waitView((v) => v.session?.phase === 'review' && !!v.session.review);
    expect(rev.session!.review!.events.length).toBeGreaterThan(0);
    const av = await alice.waitView((v) => v.session?.phase === 'review');
    expect(av.session!.review).toBeUndefined(); expect(JSON.stringify(av)).not.toContain('interventions');
    // Players cannot submit during review.
    expect((await alice.cmd({ type: 'submitOrders', worldId: wid, turn, submissionId: 's2', orders: [] })).ok).toBe(false);
    // DM suppresses nothing but inserts a hidden adjustment, approves without reveal.
    await dm.ok({ type: 'timeline', worldId: wid, op: 'add', intervention: { type: 'setEntity', tick: rev.session!.review!.startTick + 2, target: bram.id, patch: { conditions: { stamina: 50 } } } });
    const endState = dm.view!.session!.review!.endState;
    await dm.ok({ type: 'approve', worldId: wid, reveal: false });
    await until(() => alice.playbacks.length > 0);
    const pb = alice.playbacks.at(-1); expect(pb.turn).toBe(turn);
    expect(pb.events.find((e: any) => e.type === 'dmAdjust')).toBeUndefined();
    const nv = await alice.waitView((v) => v.session?.turn === turn + 1);
    expect(nv.session!.phase).toBe('planning');
    // TL-7: the approved end state is the next start state and persisted records match.
    const dmv = await dm.waitView((v) => v.session?.turn === turn + 1);
    expect(JSON.stringify(dmv.world!.entities[ana.id].pos)).toBe(JSON.stringify(endState.entities[ana.id].pos));
    const rec = (await api(h, 'GET', `/api/campaigns/${dmv.campaign.id}/characters`, dm.token)).data.find((c: any) => c.id === bram.id);
    expect(rec.state.conditions.stamina).toBeCloseTo((dmv.world!.entities[bram.id] as any).conditions.stamina, 5);
    dm.close(); alice.close(); bob.close();
  });

  it('MP-4 permissions: players cannot command others, act as DM or read DM data', async () => {
    h = await boot();
    const { cid, wid, alice, dm, bram, tokens } = await demoSetup(h);
    const turn = alice.view!.session!.turn;
    const r1 = await alice.cmd({ type: 'submitOrders', worldId: wid, turn, submissionId: 'x', orders: [{ characterId: bram.id, move: 'stop' }] });
    expect(r1.ok).toBe(false); expect(r1.error).toMatch(/do not control/);
    for (const c of [{ type: 'simulate', worldId: wid }, { type: 'approve', worldId: wid }, { type: 'editWorld', worldId: wid, ops: [] }, { type: 'focusWorld', worldId: wid }])
      expect((await alice.cmd(c)).ok).toBe(false);
    const sandbox = dm.view!.worlds.find((w) => w.kind === 'sandbox')!;
    expect((await alice.cmd({ type: 'setReady', worldId: sandbox.id, ready: true })).error).toMatch(/not available/);
    expect((await api(h, 'GET', `/api/campaigns/${cid}/assets`, tokens.alice)).status).toBe(403);
    expect((await api(h, 'POST', `/api/campaigns/${cid}/characters/${bram.id}/care`, tokens.alice, { hours: 1 })).status).toBe(403);
    expect((await api(h, 'PUT', `/api/campaigns/${cid}/characters/${bram.id}`, tokens.alice, { name: 'Mine now' })).status).toBe(403);
    // Hidden spike trap never reaches a player; abilities are enforced.
    expect(Object.values(alice.view!.world!.entities).some((e: any) => e.defId === 'spikeTrap')).toBe(false);
    expect(Object.values(dm.view!.world!.entities).some((e: any) => e.defId === 'spikeTrap')).toBe(true);
    const r2 = await alice.cmd({ type: 'submitOrders', worldId: wid, turn, submissionId: 'y', orders: [{ characterId: alice.view!.characters[0].id, actions: [{ actionId: 'firebolt', target: { x: 10, y: 8 } }] }] });
    expect(r2.error).toMatch(/does not have the ability/);
    // Other characters' exact conditions and orders are not visible to players.
    const kesh = Object.values(alice.view!.world!.entities).find((e: any) => e.name === 'Kesh') as any;
    expect(kesh.sheet.attributes.strength).toBe(0); expect(kesh.orders.queue).toEqual([]);
    // A non-member cannot subscribe.
    const zed = (await api(h, 'POST', '/api/register', undefined, { username: 'zed', password: 'password-z' })).data.token;
    const z = await new TestClient(h, zed).connect(); z.ws.send(JSON.stringify({ t: 'sub', campaignId: cid })); await sleep(150);
    expect(z.errors.join()).toMatch(/not a member/); expect(z.view).toBeNull(); z.close();
  });

  it('MP-5 reconnect restores the view and pending submission; MP-7 duplicates and stale turns', async () => {
    h = await boot();
    const { cid, wid, alice, ana, dm, tokens } = await demoSetup(h);
    const turn = alice.view!.session!.turn;
    const order = { characterId: ana.id, move: { target: { x: 9, y: 8 }, gait: 'walk', stop: true } };
    await alice.ok({ type: 'submitOrders', worldId: wid, turn, submissionId: 'dup', orders: [order] });
    const again = await alice.ok({ type: 'submitOrders', worldId: wid, turn, submissionId: 'dup', orders: [order] }); expect(again.duplicate).toBe(true);
    expect((await alice.cmd({ type: 'submitOrders', worldId: wid, turn: turn - 1, submissionId: 'old', orders: [order] })).error).toMatch(/Stale turn/);
    alice.close(); await sleep(100);
    expect((await dm.waitView((v) => !v.members.find((m) => m.name === 'Alice')!.online)).members.find((m) => m.name === 'Alice')!.online).toBe(false);
    const a2 = await new TestClient(h, tokens.alice).connect(); const v = await a2.sub(cid);
    expect(v.session!.mine!.orders[0].move).toEqual({ target: { x: 9, y: 8 }, gait: 'walk', stop: true });
    // Entity counts never change from repeated submissions.
    const n0 = Object.keys(dm.view!.world!.entities).length;
    for (let i = 0; i < 3; i++) await a2.ok({ type: 'submitOrders', worldId: wid, turn, submissionId: `r${i}`, orders: [order] });
    await sleep(50); expect(Object.keys(dm.view!.world!.entities).length).toBe(n0);
    a2.close();
  });

  it('TL-5 timeline undo/redo/reset through the server', async () => {
    h = await boot();
    const { wid, dm, ana } = await demoSetup(h);
    await dm.ok({ type: 'simulate', worldId: wid });
    const base = (await dm.waitView((v) => !!v.session?.review)).session!.review!;
    const ins = { type: 'insert', tick: base.startTick + 3, effect: { kind: 'knockdown', target: ana.id } };
    await dm.ok({ type: 'timeline', worldId: wid, op: 'add', intervention: ins });
    const v1 = await dm.waitView((v) => v.session!.review!.interventions.length === 1);
    expect(v1.session!.review!.diff.added.length).toBeGreaterThan(0);
    const withKd = JSON.stringify(v1.session!.review!.events);
    await dm.ok({ type: 'timeline', worldId: wid, op: 'undo' });
    const v2 = await dm.waitView((v) => v.session!.review!.interventions.length === 0);
    expect(JSON.stringify(v2.session!.review!.events)).toBe(JSON.stringify(base.events));
    await dm.ok({ type: 'timeline', worldId: wid, op: 'redo' });
    const v3 = await dm.waitView((v) => v.session!.review!.interventions.length === 1); expect(JSON.stringify(v3.session!.review!.events)).toBe(withKd);
    await dm.ok({ type: 'timeline', worldId: wid, op: 'reset' });
    await dm.waitView((v) => v.session!.review!.interventions.length === 0 && v.session!.review!.canUndo);
    expect((await dm.cmd({ type: 'timeline', worldId: wid, op: 'add', intervention: { type: 'modify', eventKey: 'x', changes: { hacker: 1 } } })).error).toMatch(/cannot modify/);
  });
});

describe('MP-6 persistence across restart', () => {
  it('keeps campaign, world, session phase and pending timeline', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'caus-')); const dbPath = join(dir, 'db.sqlite');
    h = await boot({ dbPath });
    let { cid, wid, dm, ana, tokens } = await demoSetup(h);
    await dm.ok({ type: 'simulate', worldId: wid });
    await dm.ok({ type: 'timeline', worldId: wid, op: 'add', intervention: { type: 'insert', tick: dm.view!.world!.tick + 4, effect: { kind: 'knockdown', target: ana.id } } });
    const before = (await dm.waitView((v) => v.session!.review!.interventions.length === 1)).session!.review!;
    dm.close(); await h.close();
    h = await boot({ dbPath });
    const d2 = await new TestClient(h, tokens.dm).connect(); const v = await d2.sub(cid);
    expect(v.session!.phase).toBe('review'); expect(v.session!.review!.interventions).toHaveLength(1);
    expect(JSON.stringify(v.session!.review!.events)).toBe(JSON.stringify(before.events));
    await d2.ok({ type: 'approve', worldId: wid });
    const after = await d2.waitView((x) => x.session!.phase === 'planning');
    expect((after.world!.entities[ana.id] as any).posture).not.toBe('standing');
    d2.close();
  });
});

describe('MP-8 independent campaigns', () => {
  it('commands in one campaign do not affect another', async () => {
    h = await boot();
    const { wid, dm, alice } = await demoSetup(h);
    const t2 = (await api(h, 'POST', '/api/campaigns', dm.token, { name: 'Second' })).data;
    const dm2 = await new TestClient(h, dm.token).connect(); const v2 = await dm2.sub(t2.id);
    const turn2 = v2.session!.turn; let views2 = 0; dm2.ws.on('message', (r) => { if (JSON.parse(String(r)).t === 'view') views2++; });
    await dm.ok({ type: 'simulate', worldId: wid }); await dm.ok({ type: 'approve', worldId: wid });
    await sleep(150);
    expect(views2).toBe(0); expect(dm2.view!.session!.turn).toBe(turn2);
    expect((await dm2.cmd({ type: 'approve', worldId: wid })).error).toMatch(/not found/i);
    void alice;
  });
});
