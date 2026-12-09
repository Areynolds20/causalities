// QA cycle 5: regression tests for every finding of the independent security/integrity review.
import { afterEach, describe, expect, it } from 'vitest';
import net from 'node:net';
import WebSocket from 'ws';
import { api, boot, demoSetup, login, sleep, TestClient, until } from './harness';
import type { ServerHandle } from '../../src/server/main';

let h: ServerHandle | null = null;
afterEach(async () => { if (h) await h.close(); h = null; delete process.env.HEARTBEAT_MS; });

describe('QA5 independent review findings', () => {
  it('R1 a malformed WebSocket frame cannot crash the server', async () => {
    h = await boot();
    const sock = net.connect(h.port, '127.0.0.1'); await new Promise((r) => sock.once('connect', r));
    sock.write('GET /ws HTTP/1.1\r\nHost: 127.0.0.1\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n');
    await new Promise((r) => sock.once('data', r));
    sock.write(Buffer.from([0x81, 0x02, 0x68, 0x69])); // unmasked client frame: protocol violation
    await sleep(200); sock.destroy();
    expect((await api(h, 'GET', '/api/health')).data.ok).toBe(true);
  });

  it('R2/R10 sheets: templateId and skin are validated, sizes and character counts are capped', async () => {
    h = await boot(); const { cid, tokens } = await demoSetup(h);
    const r = await api(h, 'POST', `/api/campaigns/${cid}/characters`, tokens.alice, { name: 'Big', templateId: 'scout', sheet: { templateId: 'x'.repeat(100000), skinId: 'blue' } });
    expect(r.status).toBe(200); expect(r.data.sheet.templateId).toBe('scout');
    expect((await api(h, 'PUT', `/api/campaigns/${cid}/characters/${r.data.id}`, tokens.alice, { sheet: { skinId: 'constructor' } })).data.error).toMatch(/Unknown token skin/);
    expect((await api(h, 'PUT', `/api/campaigns/${cid}/characters/${r.data.id}`, tokens.alice, { sheet: { appearance: { image: 'x'.repeat(800000) } } })).status).toBe(400);
    let last = 0; for (let i = 0; i < 9; i++) last = (await api(h, 'POST', `/api/campaigns/${cid}/characters`, tokens.alice, { name: `c${i}` })).status;
    expect(last).toBe(403);
  });

  it('R3/R4/R5 players learn nothing about hidden entities, exact enemy wounds, DM notes, packs or unrevealed edits', async () => {
    h = await boot(); const { cid, wid, dm, alice, ana } = await demoSetup(h);
    const kesh = Object.values(dm.view!.world!.entities).find((e: any) => e.name === 'Kesh')!;
    const cora = Object.values(dm.view!.world!.entities).find((e: any) => e.name === 'Cora Lin')!;
    await dm.ok({ type: 'editWorld', worldId: wid, ops: [{ op: 'updateEntity', id: kesh.id, patch: { hidden: true, name: 'Hidden Assassin', notes: 'DM SECRET' } }, { op: 'moveEntity', id: kesh.id, pos: { x: 8.75, y: 8.2 } }, { op: 'updateEntity', id: cora.id, patch: { notes: 'DM SECRET 2' } }] });
    const kesh2 = Object.values(dm.view!.world!.entities).find((e: any) => e.name === 'Ruk')!;
    await alice.ok({ type: 'submitOrders', worldId: wid, turn: 1, submissionId: 'k', orders: [{ characterId: ana.id, actions: [{ actionId: 'kick', target: { x: 8.75, y: 8.2 }, height: 'mid' }] }] });
    const av = await alice.waitView((v) => !!v.session?.mine);
    const avJson = JSON.stringify({ ...av, content: undefined });
    for (const bad of ['Hidden Assassin', 'DM SECRET', '"intended"', 'damageRules']) expect(avJson, bad).not.toContain(bad);
    expect(Object.values(av.world!.entities).some((e: any) => e.location?.type === 'inventory' && e.location.by === cora.id)).toBe(false);
    expect((av.world!.entities[kesh2.id] as any).sheet.abilities).toEqual([]);
    // DM wounds Ruk with a modified, force-boosted blow and approves without revealing.
    await dm.ok({ type: 'simulate', worldId: wid });
    await dm.ok({ type: 'timeline', worldId: wid, op: 'add', intervention: { type: 'insert', tick: 2, effect: { kind: 'injure', target: kesh2.id, injury: 'laceration', location: 'torso', severity: 0.521 } } });
    await dm.ok({ type: 'approve', worldId: wid, reveal: false }); await until(() => alice.playbacks.length > 0);
    const pb = JSON.stringify(alice.playbacks.at(-1));
    for (const bad of ['Hidden Assassin', '0.521', '"dm:', '[force', 'DM:']) expect(pb, bad).not.toContain(bad);
    const ruk = alice.playbacks.at(-1).events.find((e: any) => e.type === 'injury' && e.target === kesh2.id);
    expect(ruk).toBeTruthy(); expect(ruk.data.severity).toBeUndefined(); expect(ruk.summary).toMatch(/laceration/);
    expect((await api(h, 'GET', `/api/campaigns/${cid}`, (alice as any).token)).data.settings.damageRules).toBeUndefined();
  });

  it('R6 character records cannot change under a pending review', async () => {
    h = await boot(); const { cid, wid, dm, ana, bram, tokens } = await demoSetup(h);
    await dm.ok({ type: 'simulate', worldId: wid });
    expect((await api(h, 'PUT', `/api/campaigns/${cid}/characters/${ana.id}`, tokens.dm, { controllerUserId: null })).status).toBe(409);
    expect((await api(h, 'DELETE', `/api/campaigns/${cid}/characters/${bram.id}`, tokens.dm)).status).toBe(409);
  });

  it('R7/R8 removing a member revokes the code, control and orders; join codes are rate limited', async () => {
    h = await boot(); const { cid, wid, dm, bob, bram, tokens } = await demoSetup(h);
    const oldCode = (await api(h, 'GET', `/api/campaigns/${cid}`, tokens.dm)).data.joinCode;
    await bob.ok({ type: 'submitOrders', worldId: wid, turn: 1, submissionId: 'b', orders: [{ characterId: bram.id, move: { target: { x: 15, y: 10 }, gait: 'sprint', stop: true } }] });
    const bobId = dm.view!.members.find((m) => m.name === 'Bob')!.userId;
    expect((await api(h, 'DELETE', `/api/campaigns/${cid}/members/${bobId}`, tokens.dm)).status).toBe(200);
    expect((await api(h, 'GET', `/api/campaigns/${cid}`, tokens.dm)).data.joinCode).not.toBe(oldCode);
    expect((await api(h, 'POST', '/api/campaigns/join', tokens.bob, { code: oldCode })).status).toBe(404);
    const w = h.game.world(cid, wid); expect((w.state.entities[bram.id] as any).controller.type).toBe('npc'); expect(w.session.submissions[bobId]).toBeUndefined();
    expect(h.game.mergedOrders(w).some((o) => o.characterId === bram.id)).toBe(false);
    let throttled = false; for (let i = 0; i < 30 && !throttled; i++) { const r = await api(h, 'POST', '/api/campaigns/join', tokens.bob, { code: `ZZZZZZ${i}` }); throttled = /Too many/.test(r.data.error || ''); }
    expect(throttled).toBe(true);
  });

  it('R9 oversized login names are rejected before they reach memory', async () => {
    h = await boot({ demo: false });
    for (let i = 0; i < 5; i++) expect((await api(h, 'POST', '/api/login', undefined, { username: 'x'.repeat(1_000_000) + i, password: 'pw' })).status).toBe(400);
    expect([...(h.auth as any).attempts.keys()].every((k: string) => k.length <= 80)).toBe(true);
  });

  it('R11 map edits are atomic', async () => {
    h = await boot(); const { cid, wid, dm } = await demoSetup(h);
    const before = Object.keys(h.game.world(cid, wid).state.entities).length;
    const r = await dm.cmd({ type: 'editWorld', worldId: wid, ops: [{ op: 'placeObject', defId: 'barrel', pos: { x: 3, y: 3 } }, { op: 'nope' }] });
    expect(r.ok).toBe(false);
    expect(Object.keys(h.game.world(cid, wid).state.entities)).toHaveLength(before);
    const disk: any = h.db.get('SELECT state FROM worlds WHERE id = ?', wid); expect(Object.keys(JSON.parse(disk.state).entities)).toHaveLength(before);
  });

  it('R12 sockets whose session expires are closed', async () => {
    process.env.HEARTBEAT_MS = '200'; h = await boot(); const { alice } = await demoSetup(h);
    h.db.run('UPDATE sessions SET expires_at = 0'); await until(() => alice.ws.readyState === WebSocket.CLOSED, 5000);
    expect(alice.ws.readyState).toBe(WebSocket.CLOSED);
    void login; void TestClient;
  });
});
