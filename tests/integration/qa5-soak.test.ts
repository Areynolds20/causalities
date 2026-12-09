// QA cycle 5: a long, fully integrated multiplayer session (players + DM-controlled NPCs + environment + DM edits + restart).
import { describe, expect, it } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { api, boot, demoSetup, sleep, TestClient } from './harness';
import { simulateTurn } from '../../src/shared/engine/simulate';
import type { CharacterEntity, WorldState } from '../../src/shared/types';
import { isChar, isObj } from '../../src/shared/engine/world';

const near = (a: any, b: any) => Math.hypot(a.x - b.x, a.y - b.y);
function plan(w: WorldState, c: CharacterEntity, target: CharacterEntity | undefined, t: number, tag: string) {
  if (!c.alive || !c.conscious || !target) return null;
  if (c.orders.active || c.orders.queue.length) return null; // continuing actions need no new input
  if (c.posture === 'prone') return { characterId: c.id, actions: [{ actionId: 'stand' }] };
  const held = [c.hands.right, c.hands.left].map((id) => (id ? w.entities[id] : null)).find((e) => isObj(e) && ['sword', 'club', 'knife'].includes(e.defId)) as any;
  const d = near(c.pos, target.pos);
  const dir = { x: (target.pos.x - c.pos.x) / (d || 1), y: (target.pos.y - c.pos.y) / (d || 1) };
  const stopAt = { x: target.pos.x - dir.x * 0.75, y: target.pos.y - dir.y * 0.75 };
  const act = d < 1.6 ? [{ actionId: held ? (held.defId === 'knife' ? 'stab' : 'swing') : (t % 3 === 0 ? 'kick' : 'punch'), target: target.pos, height: t % 4 === 0 ? 'high' : 'mid' }] : [];
  return { characterId: c.id, move: d > 0.9 ? { target: stopAt, gait: d > 4 ? 'sprint' : 'run', stop: true } : 'stop', actions: act, _tag: tag };
}

describe('QA5 integrated soak session', () => {
  it('30 turns of a full tavern brawl with DM edits and a mid-session restart stay consistent and reproducible', async () => {
    const dbPath = join(mkdtempSync(join(tmpdir(), 'caus5-')), 'soak.sqlite');
    let h = await boot({ dbPath });
    let { cid, wid, dm, alice, bob, ana, bram, tokens } = await demoSetup(h);
    const npcIds = () => Object.values(dm.view!.world!.entities).filter((e: any) => isChar(e) && (e.name === 'Kesh' || e.name === 'Ruk' || e.name === 'Cora Lin')).map((e) => e.id);
    const stats = { simMs: [] as number[], editMs: [] as number[], approveMs: [] as number[], viewBytes: [] as number[], events: 0, types: new Set<string>() };
    const errors: string[] = [];
    for (let t = 1; t <= 30; t++) {
      const v = dm.view!; const w = v.world!; const E = (id: string) => w.entities[id] as CharacterEntity;
      const byName = (n: string) => Object.values(w.entities).find((e: any) => isChar(e) && e.name === n) as CharacterEntity;
      const foes = ['Kesh', 'Ruk'].map(byName).filter((c) => c && c.alive && c.conscious);
      const heroes = [E(ana.id), E(bram.id)].filter((c) => c && c.alive && c.conscious);
      const nearest = (c: CharacterEntity, list: CharacterEntity[]) => [...list].sort((a, b) => near(a.pos, c.pos) - near(b.pos, c.pos))[0];
      // Players plan (unchanged orders are skipped: their characters simply continue).
      const pa = plan(w, E(ana.id), nearest(E(ana.id), foes), t, 'ana'); const pb = plan(w, E(bram.id), nearest(E(bram.id), foes), t, 'bram');
      const r1 = await alice.cmd({ type: 'submitOrders', worldId: wid, turn: w.turn, submissionId: `a${t}`, orders: pa ? [pa] : [] });
      if (!r1.ok) errors.push(`alice t${t}: ${r1.error}`);
      // DM plans NPCs: thugs fight, Cora bandages a bleeding ally or follows Bram.
      const npcOrders: any[] = [];
      for (const n of ['Kesh', 'Ruk']) { const c = byName(n); const p = c && plan(w, c, nearest(c, heroes), t + 1, n); if (p) npcOrders.push(p); }
      const cora = byName('Cora Lin'); const hurt = heroes.find((c) => c.injuries.some((i) => i.treatment === 'none' && ['laceration', 'puncture', 'severedArtery'].includes(i.defId)));
      if (cora?.alive && cora.conscious && !cora.orders.active && !cora.orders.queue.length) {
        if (hurt && near(cora.pos, hurt.pos) < 1.2 && Object.values(w.entities).some((e: any) => e.defId === 'bandage' && e.location?.by === cora.id)) npcOrders.push({ characterId: cora.id, move: 'stop', actions: [{ actionId: 'treat', target: hurt.pos, healingId: 'bandage' }] });
        else if (hurt) npcOrders.push({ characterId: cora.id, move: { target: { x: hurt.pos.x - 0.7, y: hurt.pos.y + 0.3 }, gait: 'run', stop: true } });
      }
      const r2 = await dm.cmd({ type: 'submitOrders', worldId: wid, turn: w.turn, submissionId: `d${t}`, orders: npcOrders });
      if (!r2.ok) errors.push(`dm t${t}: ${r2.error}`);
      const r3 = await bob.cmd({ type: 'submitOrders', worldId: wid, turn: w.turn, submissionId: `b${t}`, orders: pb ? [pb] : [] });
      if (!r3.ok && pb) errors.push(`bob t${t}: ${r3.error}`); // a player with nobody left to command may be skipped by auto-simulation
      // Everyone online is now ready → auto-simulation → review.
      let s0 = performance.now();
      const rv = await dm.waitView((x) => x.session?.phase === 'review' && !!x.session.review, 6000); stats.simMs.push(performance.now() - s0);
      const review = rv.session!.review!;
      // DM edits on some turns.
      const firstOf = (type: string) => review.events.find((e) => e.type === type && !e.dm);
      let edit: any = null;
      if (t % 5 === 0 && firstOf('injury')) edit = { type: 'modify', eventKey: firstOf('injury')!.key, changes: { severity: 0.05 } };
      else if (t % 7 === 0 && firstOf('hit')) edit = { type: 'suppress', eventKey: firstOf('hit')!.key };
      else if (t === 9) edit = { type: 'insert', tick: review.startTick + 10, effect: { kind: 'damage', target: Object.values(w.entities).find((e: any) => e.defId === 'explosiveBarrel')!.id, damage: { type: 'burn', magnitude: 3 } } };
      else if (t === 16) edit = { type: 'insert', tick: review.startTick + 4, effect: { kind: 'damage', target: Object.values(w.entities).find((e: any) => e.defId === 'lantern')!.id, damage: { type: 'blunt', magnitude: 5 } } };
      if (edit) { s0 = performance.now(); await dm.ok({ type: 'timeline', worldId: wid, op: 'add', intervention: edit }); await dm.waitView((x) => (x.session?.review?.interventions.length || 0) === 1); stats.editMs.push(performance.now() - s0); }
      s0 = performance.now(); await dm.ok({ type: 'approve', worldId: wid });
      await alice.waitView((x) => x.session?.turn === t + 1 && x.session.phase === 'planning'); stats.approveMs.push(performance.now() - s0);
      await dm.waitView((x) => x.session?.turn === t + 1 && x.session.phase === 'planning'); await bob.waitView((x) => x.session?.turn === t + 1); // avoid acting on a stale view
      stats.viewBytes.push(JSON.stringify(alice.view).length);
      // Reproducibility & integrity of the stored turn.
      const row: any = h.db.get('SELECT * FROM turns WHERE world_id = ? AND turn = ?', wid, t);
      const re = simulateTurn(JSON.parse(row.start_state), JSON.parse(row.orders), h.game.runtime(cid).content, JSON.parse(row.interventions));
      expect(JSON.stringify(re.endState), `turn ${t} reproducible`).toBe(row.end_state);
      const evs = JSON.parse(row.events); stats.events += evs.length; for (const e of evs) stats.types.add(e.type);
      const st: WorldState = JSON.parse(row.end_state);
      for (const e of Object.values(st.entities)) if (isObj(e) && !e.removed && e.location.type === 'held') expect((st.entities[e.location.by] as CharacterEntity).hands[e.location.hand]).toBe(e.id);
      for (const c of Object.values(st.entities)) if (isChar(c) && c.characterId) {
        const rec = (h.db.get('SELECT state FROM characters WHERE id = ?', c.characterId) as any); const s = JSON.parse(rec.state);
        expect(s.conditions.blood).toBeCloseTo(c.conditions.blood, 6); expect(s.injuries.length).toBe(c.injuries.length);
      }
      // Players' playback never includes suppressed or DM-adjust events.
      await sleep(30); const pbk = alice.playbacks.find((p) => p.turn === t);
      expect(pbk, `alice playback t${t}`).toBeTruthy(); expect(pbk.events.some((e: any) => e.dm?.suppressed || e.type === 'dmAdjust')).toBe(false);
      // Restart the server mid-session.
      if (t === 12) {
        dm.close(); alice.close(); bob.close(); await h.close(); h = await boot({ dbPath });
        dm = await new TestClient(h, tokens.dm).connect(); alice = await new TestClient(h, tokens.alice).connect(); bob = await new TestClient(h, tokens.bob).connect();
        await dm.sub(cid); await alice.sub(cid); await bob.sub(cid);
        expect(dm.view!.session!.turn).toBe(13);
      }
    }
    console.log("[QA5] errors:", JSON.stringify(errors)); expect(errors).toEqual([]);
    // Core systems must always appear; incidental outcomes vary with each campaign's random seed, so require most of them.
    for (const t of ['hit', 'injury', 'explosion', 'stateChange', 'spawn']) expect(stats.types.has(t), `saw ${t}`).toBe(true);
    expect(['knockdown', 'treatment', 'actionMiss', 'collision', 'hazard', 'land'].filter((t) => stats.types.has(t)).length).toBeGreaterThanOrEqual(3);
    const med = (a: number[]) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];
    const { mkdirSync, writeFileSync } = await import('node:fs'); mkdirSync('test-results', { recursive: true });
    writeFileSync('test-results/qa5-metrics.json', JSON.stringify({ events: stats.events, eventTypes: [...stats.types], reviewLatencyMedianMs: med(stats.simMs), editRegenMedianMs: med(stats.editMs), edits: stats.editMs.length, approveToNextTurnMedianMs: med(stats.approveMs), playerViewKB: Math.round(med(stats.viewBytes) / 1024) }, null, 2));
    console.log(`[QA5] turns=30 events=${stats.events} types=${stats.types.size} | review latency median ${med(stats.simMs).toFixed(1)} ms | edit→regenerated median ${med(stats.editMs).toFixed(1)} ms (n=${stats.editMs.length}) | approve→next turn median ${med(stats.approveMs).toFixed(1)} ms | player view ${Math.round(med(stats.viewBytes) / 1024)} KB`);
    const finalChars = (await api(h, 'GET', `/api/campaigns/${cid}/characters`, tokens.dm)).data;
    writeFileSync('test-results/qa5-final.txt', finalChars.map((c: any) => `${c.name}: ${c.state.alive ? (c.state.conscious ? 'up' : 'down') : 'dead'}, ${c.state.injuries.length} injuries, blood ${Math.round(c.state.conditions.blood)}`).join('\n'));
    console.log('[QA5] final:', finalChars.map((c: any) => `${c.name}: ${c.state.alive ? (c.state.conscious ? 'up' : 'down') : 'dead'}, ${c.state.injuries.length} injuries, blood ${Math.round(c.state.conditions.blood)}`).join(' | '));
    dm.close(); alice.close(); bob.close(); await h.close();
  }, 120000);
});
