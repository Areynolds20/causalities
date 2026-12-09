// QA cycle 3: concurrency, races, authorization, information leaks, disconnects and durable state.
import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import WebSocket from 'ws';
import { api, boot, demoSetup, login, sleep, TestClient, until } from './harness';
import type { ServerHandle } from '../../src/server/main';

let h: ServerHandle | null = null;
afterEach(async () => { if (h) await h.close(); h = null; });

async function addPlayer(h: ServerHandle, cid: string, dmToken: string, name: string) {
  const t = (await api(h, 'POST', '/api/register', undefined, { username: name, password: `pw-${name}-123` })).data.token;
  const code = (await api(h, 'GET', `/api/campaigns/${cid}`, dmToken)).data.joinCode;
  await api(h, 'POST', '/api/campaigns/join', t, { code });
  const me = (await api(h, 'GET', '/api/me', t)).data.user;
  const ch = (await api(h, 'POST', `/api/campaigns/${cid}/characters`, dmToken, { name: `${name}'s hero`, templateId: 'scout', controllerUserId: me.id })).data;
  return { token: t, user: me, ch };
}

describe('QA3 races and concurrency', () => {
  it('simultaneous commits from four players trigger exactly one simulation; concurrent approvals advance one turn', async () => {
    h = await boot(); const { cid, wid, dm, alice, bob, ana, bram, tokens } = await demoSetup(h);
    const carol = await addPlayer(h, cid, tokens.dm, 'carol'); const dave = await addPlayer(h, cid, tokens.dm, 'dave');
    await dm.ok({ type: 'editWorld', worldId: wid, ops: [{ op: 'placeCharacter', characterId: carol.ch.id, pos: { x: 4, y: 6 } }, { op: 'placeCharacter', characterId: dave.ch.id, pos: { x: 4, y: 8 } }] });
    const c = await new TestClient(h, carol.token).connect(); await c.sub(cid); const d = await new TestClient(h, dave.token).connect(); await d.sub(cid);
    const mk = (cl: TestClient, id: string, x: number) => cl.cmd({ type: 'submitOrders', worldId: wid, turn: 1, submissionId: `s-${id}-${x}`, orders: [{ characterId: id, move: { target: { x, y: 9 }, gait: 'run', stop: true } }] });
    await mk(alice, ana.id, 9); // Alice revises her orders before the others commit; the latest submission must win.
    const res = await Promise.all([mk(alice, ana.id, 9.5), mk(bob, bram.id, 10), mk(c, carol.ch.id, 5), mk(d, dave.ch.id, 6)]);
    expect(res.every((r) => r.ok)).toBe(true);
    await dm.waitView((v) => v.session?.phase === 'review');
    expect((await dm.cmd({ type: 'simulate', worldId: wid })).error).toMatch(/Already reviewing/);
    const [a1, a2] = await Promise.all([dm.cmd({ type: 'approve', worldId: wid }), dm.cmd({ type: 'approve', worldId: wid })]);
    expect([a1.ok, a2.ok].filter(Boolean)).toHaveLength(1);
    await sleep(100);
    expect((h.db.get('SELECT COUNT(*) n FROM turns WHERE world_id = ?', wid) as any).n).toBe(1);
    expect(h.game.world(cid, wid).state.turn).toBe(2);
    // Ana got Alice's *latest* submission.
    const row: any = h.db.get('SELECT orders FROM turns WHERE world_id = ?', wid);
    expect(JSON.parse(row.orders).find((o: any) => o.characterId === ana.id).move.target.x).toBe(9.5);
    c.close(); d.close();
  });

  it('auto-simulation waits only for online players', async () => {
    h = await boot(); const { wid, dm, alice, bob, ana } = await demoSetup(h);
    bob.close(); await until(() => ![...h!.game.conns].some((c) => c.user?.username === 'bob')); // the server has processed the disconnect
    await alice.ok({ type: 'submitOrders', worldId: wid, turn: 1, submissionId: 'x', orders: [{ characterId: ana.id, move: 'stop' }] });
    const v = await dm.waitView((x) => x.session?.phase === 'review'); expect(v.session!.review).toBeTruthy();
  });

  it('the DM can add NPC orders during review; the timeline regenerates and keeps DM edits', async () => {
    h = await boot(); const { wid, dm, alice, ana } = await demoSetup(h);
    const kesh = Object.values(dm.view!.world!.entities).find((e: any) => e.name === 'Kesh')!;
    await alice.ok({ type: 'submitOrders', worldId: wid, turn: 1, submissionId: 'a', orders: [{ characterId: ana.id, move: 'stop' }] });
    // Bob is online but has not committed, so the DM resolves manually after adding an edit.
    await dm.ok({ type: 'simulate', worldId: wid });
    await dm.ok({ type: 'timeline', worldId: wid, op: 'add', intervention: { type: 'insert', tick: 3, effect: { kind: 'narrate', text: 'x' } } });
    const before = (await dm.waitView((v) => v.session!.review!.interventions.length === 1)).session!.review!;
    expect(before.events.some((e) => e.actor === kesh.id && e.type === 'actionStart')).toBe(false);
    await dm.ok({ type: 'submitOrders', worldId: wid, turn: 1, submissionId: 'npc', orders: [{ characterId: kesh.id, actions: [{ actionId: 'punch', target: { x: 14, y: 8.4 } }] }] });
    const after = (await dm.waitView((v) => v.session!.review!.events.some((e) => e.actor === kesh.id && e.type === 'actionStart'))).session!.review!;
    expect(after.interventions).toHaveLength(1);
    expect((await alice.cmd({ type: 'submitOrders', worldId: wid, turn: 1, submissionId: 'late', orders: [] })).error).toMatch(/closed/);
  });

  it('a DM disconnect during review loses nothing', async () => {
    h = await boot(); const { cid, wid, dm, ana, tokens } = await demoSetup(h);
    await dm.ok({ type: 'simulate', worldId: wid }); await dm.ok({ type: 'timeline', worldId: wid, op: 'add', intervention: { type: 'insert', tick: 5, effect: { kind: 'knockdown', target: ana.id } } });
    dm.close(); await sleep(100);
    const d2 = await new TestClient(h, tokens.dm).connect(); const v = await d2.sub(cid);
    expect(v.session!.phase).toBe('review'); expect(v.session!.review!.interventions).toHaveLength(1); d2.close();
  });
});

describe('QA3 authorization and hostile clients', () => {
  it('rejects prototype-key ids and foreign characters from players', async () => {
    h = await boot(); const { wid, alice, ana } = await demoSetup(h);
    const npc = Object.values(alice.view!.world!.entities).find((e: any) => e.name === 'Kesh')!;
    const tries = [
      [{ characterId: ana.id, actions: [{ actionId: 'constructor' }] }, /unknown action/],
      [{ characterId: ana.id, actions: [{ actionId: '__proto__' }] }, /unknown action/],
      [{ characterId: '__proto__', move: 'stop' }, /unknown character/],
      [{ characterId: npc.id, move: 'stop' }, /do not control/],
      [{ characterId: ana.id, actions: [{ actionId: 'treat', healingId: 'toString' }] }, /unknown healing/],
      [{ characterId: ana.id, actions: [{ actionId: 'throw', itemId: 'hasOwnProperty' }] }, /not carried/],
      [{ characterId: ana.id, actions: Array.from({ length: 7 }, () => ({ actionId: 'wait' })) }, /at most 6/],
      [{ characterId: ana.id, move: { target: { x: 'NaN', y: 3 } } }, /finite/],
    ] as const;
    for (const [o, re] of tries) { const r = await alice.cmd({ type: 'submitOrders', worldId: wid, turn: 1, submissionId: Math.random().toString(), orders: [o] }); expect(r.ok, JSON.stringify(o)).toBe(false); expect(r.error).toMatch(re); }
    // Out-of-bounds targets are clamped rather than trusted.
    await alice.ok({ type: 'submitOrders', worldId: wid, turn: 1, submissionId: 'clamp', orders: [{ characterId: ana.id, move: { target: { x: 1e9, y: -50 }, gait: 'warp', stop: true } }] });
    const mine = (await alice.waitView((v) => v.session?.mine?.submissionId === 'clamp')).session!.mine!.orders[0] as any;
    expect(mine.move.target).toEqual({ x: 22, y: 0 }); expect(mine.move.gait).toBe('run');
  });

  it('REST endpoints enforce ownership (no IDOR) and DM-only data', async () => {
    h = await boot(); const { cid, wid, ana, bram, tokens } = await demoSetup(h);
    expect((await api(h, 'PUT', `/api/campaigns/${cid}/characters/${bram.id}`, tokens.alice, { sheet: { notes: 'pwned' } })).status).toBe(403);
    const own = await api(h, 'PUT', `/api/campaigns/${cid}/characters/${ana.id}`, tokens.alice, { controllerUserId: null, sheet: { attributes: { strength: 20 }, notes: 'my notes' }, items: [{ defId: 'sword', where: 'left' }] });
    expect(own.status).toBe(403); // reassigning is DM-only
    const own2 = await api(h, 'PUT', `/api/campaigns/${cid}/characters/${ana.id}`, tokens.alice, { sheet: { attributes: { strength: 20 }, notes: 'my notes' }, items: [{ defId: 'sword', where: 'left' }] });
    expect(own2.status).toBe(200); expect(own2.data.sheet.attributes.strength).toBe(11); expect(own2.data.sheet.notes).toBe('my notes'); expect(own2.data.state.items).toHaveLength(1);
    for (const [m, p] of [['GET', `/api/campaigns/${cid}/worlds/${wid}/turns`], ['POST', `/api/campaigns/${cid}/worlds`], ['DELETE', `/api/campaigns/${cid}/worlds/${wid}`], ['POST', `/api/campaigns/${cid}/assets`], ['PATCH', `/api/campaigns/${cid}`]] as const)
      expect((await api(h, m, p, tokens.alice, m === 'GET' || m === 'DELETE' ? undefined : {})).status, `${m} ${p}`).toBe(403);
    const players = (await api(h, 'GET', `/api/campaigns/${cid}/characters`, tokens.alice)).data; expect(players.map((c: any) => c.id)).toEqual([ana.id]);
    expect((await api(h, 'GET', `/api/campaigns/${cid}/templates`, tokens.alice)).data.every((t: any) => !t.data.npc)).toBe(true);
    expect(await (await fetch(h.url + '/%2e%2e/%2e%2e/etc/passwd')).text()).not.toContain('root:');
    const traversal = await fetch(h.url + '/..%2f..%2fpackage.json'); expect(await traversal.text()).not.toContain('"devDependencies"');
  });

  it('player views never contain hidden or private data', async () => {
    h = await boot(); const { cid, wid, dm, alice, bob, bram } = await demoSetup(h);
    await bob.ok({ type: 'submitOrders', worldId: wid, turn: 1, submissionId: 'b', orders: [{ characterId: bram.id, actions: [{ actionId: 'kick', target: { x: 9, y: 10 }, height: 'low' }] }] });
    await dm.ok({ type: 'submitOrders', worldId: wid, turn: 1, submissionId: 'd', orders: [{ characterId: Object.values(dm.view!.world!.entities).find((e: any) => e.name === 'Kesh')!.id, actions: [{ actionId: 'punch', target: { x: 12, y: 8 } }] }] });
    const av = await alice.waitView((v) => !!v.session?.submitted[dm.view!.me.userId]);
    const json = JSON.stringify({ ...av, content: undefined });
    const hidden = Object.values(dm.view!.world!.entities).filter((e: any) => e.hidden).map((e) => e.id);
    expect(hidden.length).toBeGreaterThan(0); for (const id of hidden) expect(json).not.toContain(id);
    expect(json).not.toContain('"actionId":"kick"'); expect(json).not.toContain('"actionId":"punch"');
    expect(av.campaign.joinCode).toBeUndefined(); expect(av.session!.all).toBeUndefined(); expect(json).not.toContain('"timers":[{');
    const barrel = JSON.stringify(alice.content.objects.explosiveBarrel);
    expect(barrel).not.toContain('"type":"explode"'); expect(barrel).not.toContain('Ruptures'); expect(alice.content.damageRules).toEqual({});
    // Players' playback frames also exclude hidden entities.
    await dm.ok({ type: 'simulate', worldId: wid }); await dm.ok({ type: 'approve', worldId: wid }); await until(() => alice.playbacks.length > 0);
    const pb = alice.playbacks.at(-1); for (const id of hidden) expect(JSON.stringify(pb)).not.toContain(id);
    void cid;
  });

  it('logging out revokes live WebSocket sessions; bad tokens and unauthenticated commands are refused', async () => {
    h = await boot(); const { cid, alice, tokens } = await demoSetup(h);
    await api(h, 'POST', '/api/logout', tokens.alice); await until(() => alice.ws.readyState === WebSocket.CLOSED);
    expect(alice.ws.readyState).toBe(WebSocket.CLOSED);
    const raw = new WebSocket(h.url.replace('http', 'ws') + '/ws'); await new Promise((r) => raw.once('open', r));
    const msgs: any[] = []; raw.on('message', (m) => msgs.push(JSON.parse(String(m))));
    raw.send(JSON.stringify({ t: 'cmd', id: '1', cmd: { type: 'simulate', worldId: 'x' } })); raw.send(JSON.stringify({ t: 'sub', campaignId: cid })); raw.send('not json');
    raw.send(JSON.stringify({ t: 'auth', token: 'forged' })); await sleep(200);
    expect(msgs.find((m) => m.t === 'res')?.ok).toBe(false); expect(msgs.some((m) => m.t === 'err' && /Authenticate/.test(m.error))).toBe(true);
    expect(raw.readyState).toBe(WebSocket.CLOSED);
    const flood = await new TestClient(h, await login(h, 'bob', 'player-bob')).connect();
    for (let i = 0; i < 120; i++) flood.ws.send(JSON.stringify({ t: 'ping' })); await sleep(200);
    expect(flood.errors.some((e) => /slow down/.test(e))).toBe(true); flood.close();
  });
});

describe('QA3 durable state', () => {
  it('items and characters are never duplicated across turns, pickups and restarts', async () => {
    const dbPath = join(mkdtempSync(join(tmpdir(), 'caus3-')), 'db.sqlite');
    h = await boot({ dbPath }); let { cid, wid, dm, alice, ana, tokens } = await demoSetup(h);
    // Ana walks to the table knife and picks it up over a few turns.
    const knife = Object.values(dm.view!.world!.entities).find((e: any) => e.defId === 'knife' && Math.abs(e.pos.x - 6.6) < 0.1)!;
    await dm.ok({ type: 'editWorld', worldId: wid, ops: [{ op: 'moveEntity', id: ana.id, pos: { x: 6.6, y: 7.7 } }, { op: 'giveItem', characterId: ana.id, defId: 'bandage', where: 'inventory' }] });
    await alice.ok({ type: 'submitOrders', worldId: wid, turn: 1, submissionId: 's', orders: [{ characterId: ana.id, actions: [{ actionId: 'grab', target: { x: 6.6, y: 7.0 }, hand: 'left' }] }] });
    for (let t = 0; t < 3; t++) { if (dm.view!.session!.phase !== 'review') await dm.ok({ type: 'simulate', worldId: wid }); await dm.ok({ type: 'approve', worldId: wid }); await dm.waitView((v) => v.session!.turn === t + 2 && v.session!.phase === 'planning'); }
    const count = (s: any) => { const by: Record<string, number> = {}; for (const e of Object.values<any>(s.entities)) by[e.id] = (by[e.id] || 0) + 1; return by; };
    const st = h.game.world(cid, wid).state; expect(Object.values(count(st)).every((n) => n === 1)).toBe(true);
    expect((st.entities[knife.id] as any).location).toMatchObject({ type: 'held', by: ana.id });
    const rec = (await api(h, 'GET', `/api/campaigns/${cid}/characters`, tokens.dm)).data.find((c: any) => c.id === ana.id);
    expect(rec.state.items.filter((i: any) => i.id === knife.id)).toHaveLength(1);
    dm.close(); alice.close(); await h.close();
    h = await boot({ dbPath });
    const st2 = h.game.world(cid, wid).state; expect(JSON.stringify(st2)).toBe(JSON.stringify(st));
    // Placing the same character into a second encounter is refused.
    const d = await new TestClient(h, tokens.dm).connect(); await d.sub(cid);
    const w2 = (await api(h, 'POST', `/api/campaigns/${cid}/worlds`, tokens.dm, { name: 'Second' })).data.id;
    expect((await d.cmd({ type: 'editWorld', worldId: w2, ops: [{ op: 'placeCharacter', characterId: ana.id, pos: { x: 3, y: 3 } }] })).error).toMatch(/already placed/);
    // Removing her from the first encounter writes her state back, items included.
    await d.ok({ type: 'editWorld', worldId: wid, ops: [{ op: 'removeEntity', id: ana.id }] });
    const rec2 = (await api(h, 'GET', `/api/campaigns/${cid}/characters`, tokens.dm)).data.find((c: any) => c.id === ana.id);
    expect(rec2.worldId).toBeNull(); expect(rec2.state.items.map((i: any) => i.defId).sort()).toEqual(['bandage', 'knife', 'sword']);
    expect(Object.values(h.game.world(cid, wid).state.entities).some((e: any) => e.id === knife.id)).toBe(false);
    await d.ok({ type: 'editWorld', worldId: w2, ops: [{ op: 'placeCharacter', characterId: ana.id, pos: { x: 3, y: 3 } }] });
    expect(Object.values(h.game.world(cid, w2).state.entities).filter((e: any) => e.defId === 'knife')).toHaveLength(1);
    d.close();
  });
});
