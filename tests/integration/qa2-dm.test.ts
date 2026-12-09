// QA cycle 2 (server side): audit reproducibility, undo/redo stacks, hostile intervention payloads, content edits during review.
import { afterEach, describe, expect, it } from 'vitest';
import { api, boot, demoSetup, sleep } from './harness';
import type { ServerHandle } from '../../src/server/main';
import { simulateTurn } from '../../src/shared/engine/simulate';

let h: ServerHandle | null = null;
afterEach(async () => { if (h) await h.close(); h = null; });

describe('QA2 DM timeline over the server', () => {
  it('an approved turn can be re-simulated from its stored inputs to the identical end state', async () => {
    h = await boot(); const { cid, wid, dm, alice, ana } = await demoSetup(h);
    await alice.ok({ type: 'submitOrders', worldId: wid, turn: 1, submissionId: 'a', orders: [{ characterId: ana.id, move: { target: { x: 11, y: 8.3 }, gait: 'sprint', stop: false }, actions: [{ actionId: 'tackle', target: { x: 13.2, y: 8.4 } }] }] });
    await dm.ok({ type: 'simulate', worldId: wid });
    await dm.ok({ type: 'timeline', worldId: wid, op: 'add', intervention: { type: 'insert', tick: 3, effect: { kind: 'narrate', text: 'The lantern flickers.' } } });
    await dm.ok({ type: 'approve', worldId: wid });
    const row: any = h.db.get('SELECT * FROM turns WHERE world_id = ? AND turn = 1', wid);
    const content = h.game.runtime(cid).content;
    const re = simulateTurn(JSON.parse(row.start_state), JSON.parse(row.orders), content, JSON.parse(row.interventions));
    expect(JSON.stringify(re.endState)).toBe(row.end_state);
    expect(JSON.stringify(re.events)).toBe(row.events);
    expect(JSON.parse(row.end_state).tick).toBe(h.game.world(cid, wid).state.tick);
  });

  it('undo/redo survive 60 edits; a new edit clears the redo stack', async () => {
    h = await boot(); const { wid, dm, ana } = await demoSetup(h);
    await dm.ok({ type: 'simulate', worldId: wid });
    for (let i = 0; i < 60; i++) await dm.ok({ type: 'timeline', worldId: wid, op: 'add', intervention: { type: 'insert', tick: i % 50, effect: { kind: 'narrate', text: `n${i}` } } });
    await dm.waitView((v) => v.session!.review!.interventions.length === 60);
    for (let i = 0; i < 10; i++) await dm.ok({ type: 'timeline', worldId: wid, op: 'undo' });
    await dm.waitView((v) => v.session!.review!.interventions.length === 50 && v.session!.review!.canRedo);
    await dm.ok({ type: 'timeline', worldId: wid, op: 'add', intervention: { type: 'insert', tick: 4, effect: { kind: 'knockdown', target: ana.id } } });
    const v = await dm.waitView((x) => x.session!.review!.interventions.length === 51);
    expect(v.session!.review!.canRedo).toBe(false);
    expect((await dm.cmd({ type: 'timeline', worldId: wid, op: 'redo' })).error).toMatch(/Nothing to redo/);
  });

  it('hostile or malformed interventions are rejected without changing the review', async () => {
    h = await boot(); const { wid, dm, ana } = await demoSetup(h);
    await dm.ok({ type: 'simulate', worldId: wid });
    const bad = [
      { type: 'insert', tick: 'NaN', effect: { kind: 'knockdown', target: ana.id } },
      { type: 'insert', tick: 2, effect: { kind: 'explodeTheServer', target: ana.id } },
      { type: 'insert', tick: 2, effect: { kind: 'injure', target: ana.id, injury: 'bruise', location: 'tail', severity: 0.5 } },
      { type: 'insert', tick: 2, effect: { kind: 'spawn', assetId: '__proto__', pos: { x: 1, y: 1 } } },
      { type: 'setEntity', tick: 2, target: 'nobody', patch: { pos: { x: 1, y: 1 } } },
      { type: 'modify', eventKey: 'x', changes: JSON.parse('{"__proto__": {"polluted": 1}, "severity": 0.5}') },
      { type: 'modify', eventKey: 'x', changes: { constructor: 1 } },
      { type: 'rewrite-history' },
    ];
    for (const iv of bad) { const r = await dm.cmd({ type: 'timeline', worldId: wid, op: 'add', intervention: iv }); expect(r.ok, JSON.stringify(iv)).toBe(false); }
    expect((await dm.waitView((x) => !!x.session?.review)).session!.review!.interventions).toHaveLength(0);
    expect(({} as any).polluted).toBeUndefined();
    // Clamped values: a huge impulse is clamped, not rejected.
    await dm.ok({ type: 'timeline', worldId: wid, op: 'add', intervention: { type: 'insert', tick: 2, effect: { kind: 'impulse', target: ana.id, vec: { x: 1e9, y: 0 } } } });
    const v = await dm.waitView((x) => x.session!.review!.interventions.some((i: any) => i.effect?.kind === 'impulse'));
    expect((v.session!.review!.interventions.find((i: any) => i.effect?.kind === 'impulse') as any).effect.vec.x).toBe(30);
  });

  it('editing an asset during review re-simulates the pending timeline with the new definition', async () => {
    h = await boot(); const { cid, wid, dm, alice, ana, tokens } = await demoSetup(h);
    await alice.ok({ type: 'submitOrders', worldId: wid, turn: 1, submissionId: 'a', orders: [{ characterId: ana.id, move: { target: { x: 11, y: 8.3 }, gait: 'sprint', stop: false } }] });
    await dm.ok({ type: 'simulate', worldId: wid });
    const before = (await dm.waitView((v) => !!v.session?.review)).session!.review!;
    const tmpl = (await api(h, 'GET', `/api/campaigns/${cid}/assets?kind=ability`, tokens.dm)).data;
    expect(tmpl.length).toBeGreaterThan(5);
    const floor = (await api(h, 'GET', `/api/campaigns/${cid}/assets?kind=terrain`, tokens.dm)).data.find((a: any) => a.key === 'floor');
    // Terrain friction is copied into placed regions, so instead change a status effect that applies everywhere: make 'exhausted' trigger at 100 stamina.
    const st = (await api(h, 'GET', `/api/campaigns/${cid}/assets?kind=status`, tokens.dm)).data.find((a: any) => a.key === 'exhausted');
    const upd = await api(h, 'PUT', `/api/campaigns/${cid}/assets/${st.id}`, tokens.dm, { ...st, data: { ...st.data, threshold: { condition: 'stamina', below: 101 } } });
    expect(upd.status).toBe(200); void floor;
    const after = (await dm.waitView((v) => JSON.stringify(v.session?.review?.endState.entities[ana.id].pos) !== JSON.stringify(before.endState.entities[ana.id].pos))).session!.review!;
    expect(after.endState.entities[ana.id].pos.x).toBeLessThan(before.endState.entities[ana.id].pos.x);
    await sleep(10);
  });
});
