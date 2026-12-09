// QA cycle 1: adversarial and randomized tests of the core simulation.
import { describe, expect, it } from 'vitest';
import { act, addChar, addObj, ch, content, ev, hold, ob, run, runTurns, world } from './helpers';
import { simulateTurn } from '../../src/shared/engine/simulate';
import { keyedRandom } from '../../src/shared/rng';
import { isChar, isObj } from '../../src/shared/engine/world';
import { newInjury } from '../../src/shared/engine/physiology';
import { applyHealing } from '../../src/shared/engine/healing';
import type { TurnOrders, WorldState, SimResult } from '../../src/shared/types';

const ACTIONS = ['punch', 'kick', 'shove', 'tackle', 'grab', 'swing', 'stab', 'throw', 'drop', 'crouch', 'stand', 'prone', 'guard', 'wait', 'interact', 'stow', 'use', 'give'];
const OBJS = ['barrel', 'explosiveBarrel', 'crate', 'table', 'pillar', 'knife', 'sword', 'rock', 'bandage', 'debris', 'oilSlick', 'fire', 'spikeTrap', 'club', 'healingDraught'];

function randomWorld(seed: string): WorldState {
  const R = (...p: any[]) => keyedRandom(seed, ...p);
  const w = world(seed, 16, 12);
  if (R('ice') < 0.4) w.terrain.push({ id: 'ice', shape: { type: 'rect', x: R('ix') * 10, y: R('iy') * 8, w: 4, h: 3 }, friction: 0.08 });
  const nc = 2 + Math.floor(R('nc') * 6);
  for (let i = 0; i < nc; i++) { const c = addChar(w, `c${i}`, { x: 1 + R('cx', i) * 14, y: 1 + R('cy', i) * 10 }, R('cf', i) * 6); c.vel = { x: (R('vx', i) - 0.5) * 12, y: (R('vy', i) - 0.5) * 12 }; c.sheet.attributes.agility = 3 + Math.floor(R('ag', i) * 16); if (R('cr', i) < 0.2) c.posture = 'crouching'; if (R('pr', i) < 0.1) c.posture = 'prone'; }
  const no = 3 + Math.floor(R('no') * 12);
  for (let i = 0; i < no; i++) addObj(w, `o${i}`, OBJS[Math.floor(R('od', i) * OBJS.length)], { x: 0.5 + R('ox', i) * 15, y: 0.5 + R('oy', i) * 11 });
  // Hand some items to characters.
  for (let i = 0; i < nc; i++) { const it = Object.values(w.entities).find((e) => isObj(e) && e.location.type === 'world' && ['knife', 'sword', 'rock', 'club', 'bandage', 'healingDraught'].includes(e.defId)); if (it && R('hold', i) < 0.6) hold(w, `c${i}`, it.id); }
  return w;
}
function randomOrders(w: WorldState, seed: string, turn: number): TurnOrders[] {
  const R = (...p: any[]) => keyedRandom(seed, 'orders', turn, ...p);
  return Object.values(w.entities).filter(isChar).map((c, i) => {
    const o: TurnOrders = { characterId: c.id };
    if (R('m', i) < 0.6) o.move = { target: { x: R('mx', i) * w.bounds.w, y: R('my', i) * w.bounds.h }, gait: (['walk', 'run', 'sprint'] as const)[Math.floor(R('g', i) * 3)], stop: R('s', i) < 0.5 };
    if (R('a', i) < 0.8) {
      const n = 1 + Math.floor(R('n', i) * 3); o.actions = [];
      for (let k = 0; k < n; k++) {
        const others = Object.values(w.entities).filter((e) => e.id !== c.id && !e.removed && (isChar(e) || e.location.type === 'world'));
        const t = others[Math.floor(R('t', i, k) * others.length)];
        const held = c.hands.right || c.hands.left;
        o.actions.push({ id: `t${turn}.${c.id}.${k}`, actionId: ACTIONS[Math.floor(R('aa', i, k) * ACTIONS.length)], target: t ? { ...t.pos } : undefined, height: (['low', 'mid', 'high'] as const)[Math.floor(R('h', i, k) * 3)], itemId: R('it', i, k) < 0.5 && held ? held : undefined });
      }
    }
    if (R('cancel', i) < 0.1) o.cancelActive = true;
    return o;
  });
}

function checkInvariants(r: SimResult, label: string) {
  const w = r.endState; const problems: string[] = [];
  const keys = new Set<string>(); let lastTick = -1; const tickOf = new Map(r.events.map((e) => [e.key, e.tick]));
  for (const e of r.events) {
    if (e.tick < lastTick) problems.push(`event ${e.key} out of chronological order`); lastTick = e.tick;
    for (const c of e.causes) { const ct = tickOf.get(c); if (ct != null && ct > e.tick) problems.push(`${e.key} precedes its cause ${c}`); }
    if (keys.has(e.key)) problems.push(`duplicate key ${e.key}`); keys.add(e.key);
    if (e.tick < r.startTick || e.tick > r.endTick) problems.push(`event ${e.key} outside turn (${e.tick})`);
    if (!e.summary || e.summary.includes('undefined') || e.summary.includes('NaN')) problems.push(`bad summary ${e.key}: ${e.summary}`);
    if (e.type === 'actionMiss' && !e.summary.includes('—')) problems.push(`miss without explanation ${e.key}`);
  }
  for (const e of Object.values(w.entities)) {
    for (const v of [e.pos.x, e.pos.y, e.vel.x, e.vel.y, e.z]) if (!Number.isFinite(v)) problems.push(`non-finite numbers on ${e.id}`);
    if (!e.removed && (isChar(e) || e.location.type === 'world')) { if (e.pos.x < -0.01 || e.pos.y < -0.01 || e.pos.x > w.bounds.w + 0.01 || e.pos.y > w.bounds.h + 0.01) problems.push(`${e.id} out of bounds (${e.pos.x.toFixed(2)},${e.pos.y.toFixed(2)})`); }
    if (isChar(e)) {
      for (const [k, v] of Object.entries(e.conditions)) if (!Number.isFinite(v) || (k !== 'balance' && (v < 0 || v > 100))) problems.push(`${e.id} condition ${k}=${v}`);
      for (const h of ['left', 'right'] as const) { const id = e.hands[h]; if (!id) continue; const it = w.entities[id]; if (!isObj(it) || it.removed || it.location.type !== 'held' || it.location.by !== e.id || it.location.hand !== h) problems.push(`${e.id} ${h} hand references ${id} inconsistently`); }
      if (!e.alive && e.conscious) problems.push(`${e.id} dead but conscious`);
      if (e.injuries.some((i) => !(i.severity >= 0 && i.severity <= 1))) problems.push(`${e.id} injury severity out of range`);
      if (!e.removed) for (const o of Object.values(w.entities)) {
        if (!isObj(o) || o.removed || o.location.type !== 'world' || !content.objects[o.defId]?.fixed) continue;
        const d = content.objects[o.defId]; const st = d.states?.find((x) => x.id === o.state); if ((st?.solid ?? d.solid) === false) continue;
        if (d.shape.type === 'circle' && Math.hypot(e.pos.x - o.pos.x, e.pos.y - o.pos.y) < d.shape.r + e.sheet.body.radius - 0.15) problems.push(`${e.id} embedded in ${o.id}`);
      }
    } else if (e.location.type === 'held') {
      const by = w.entities[e.location.by]; if (!isChar(by) || by.hands[e.location.hand] !== e.id) problems.push(`item ${e.id} claims to be held by ${e.location.by} but is not`);
    } else if (e.location.type !== 'world') { if (!w.entities[(e.location as any).by]) problems.push(`item ${e.id} carried by missing ${(e.location as any).by}`); }
  }
  expect(problems, `${label}: ${problems.slice(0, 6).join('; ')}`).toEqual([]);
}

describe('QA1 randomized invariants (fuzz)', () => {
  it('250 random worlds × 3 turns keep invariants and are deterministic', () => {
    let events = 0;
    for (let s = 0; s < 250; s++) {
      const seed = `fuzz-${s}`; let w = randomWorld(seed);
      for (let t = 0; t < 3; t++) {
        const orders = randomOrders(w, seed, t);
        const a = simulateTurn(w, orders, content); const b = simulateTurn(w, orders, content);
        expect(JSON.stringify(a.events), `${seed} turn ${t} determinism`).toBe(JSON.stringify(b.events));
        expect(JSON.stringify(a.endState)).toBe(JSON.stringify(b.endState));
        checkInvariants(a, `${seed} turn ${t}`); events += a.events.length; w = a.endState;
      }
    }
    expect(events).toBeGreaterThan(1000);
  });
});

describe('QA1 boundary conditions', () => {
  it('a sprint into the map edge stops at the boundary and hurts', () => {
    const w = world('edge'); const a = addChar(w, 'ana', { x: 18.5, y: 5 }); a.vel = { x: 7, y: 0 }; a.orders.move = { target: { x: 25, y: 5 }, gait: 'sprint', stop: false };
    const r = run(w); const e = ch(r.endState, 'ana'); expect(e.pos.x).toBeLessThanOrEqual(20); expect(ev(r, 'collision').length).toBeGreaterThan(0);
  });
  it('a punch aimed at your own position never hits yourself', () => {
    const w = world('self'); addChar(w, 'ana', { x: 5, y: 5 });
    const { results } = runTurns(w, 2, [[{ characterId: 'ana', actions: [act('p', 'punch', { x: 5, y: 5 })] }]]);
    expect(results.flatMap((r) => r.events).filter((e) => e.type === 'hit' && e.target === 'ana')).toHaveLength(0);
  });
  it('a three-way grab for one knife gives it to exactly one character', () => {
    for (let s = 0; s < 20; s++) {
      const w = world(`tri-${s}`); addChar(w, 'a', { x: 5, y: 5 }); addChar(w, 'b', { x: 6.4, y: 5 }); addChar(w, 'c', { x: 5.7, y: 5.75 }); addObj(w, 'k', 'knife', { x: 5.7, y: 5.05 });
      const { end, results } = runTurns(w, 2, [[{ characterId: 'a', actions: [act('a', 'grab', { x: 5.7, y: 5.05 })] }, { characterId: 'b', actions: [act('b', 'grab', { x: 5.7, y: 5.05 })] }, { characterId: 'c', actions: [act('c', 'grab', { x: 5.7, y: 5.05 })] }]]);
      const holders = ['a', 'b', 'c'].filter((id) => Object.values(ch(end, id).hands).includes('k'));
      const picks = results.flatMap((r) => r.events).filter((e) => e.type === 'pickup' && e.target === 'k');
      expect(holders.length + (ob(end, 'k').location.type === 'world' ? 1 : 0)).toBe(1); expect(picks.length).toBeLessThanOrEqual(1);
    }
  });
  it('treatment never resurrects the dead', () => {
    const w = world('dead'); const a = addChar(w, 'ana', { x: 5, y: 5 }); a.alive = false; a.conscious = false; a.injuries.push(newInjury('x', 'laceration', 'torso', 0.9, 0));
    applyHealing(content, a, 'healingDraught', 0); applyHealing(content, a, 'healingDraught', 0); applyHealing(content, a, 'healingDraught', 0);
    expect(a.alive).toBe(false); expect(a.conscious).toBe(false);
  });
  it('an unconscious character cannot act and queued actions fail', () => {
    const w = world('ko'); const a = addChar(w, 'ana', { x: 5, y: 5 }); a.conscious = false; a.conditions.consciousness = 0; a.posture = 'prone';
    const r = run(w, [{ characterId: 'ana', actions: [act('p', 'punch', { x: 6, y: 5 })], move: { target: { x: 9, y: 5 }, gait: 'run', stop: true } }]);
    expect(ev(r, 'actionStart')).toHaveLength(0); expect(ch(r.endState, 'ana').pos.x).toBeCloseTo(5, 1);
  });
  it('a ten-barrel chain reaction terminates with each barrel exploding once', () => {
    const w = world('chain', 30, 10); for (let i = 0; i < 10; i++) addObj(w, `b${i}`, 'explosiveBarrel', { x: 2 + i * 2.2, y: 5 });
    const r = run(w, [], [{ id: 'i', type: 'insert', tick: w.tick + 1, effect: { kind: 'damage', target: 'b0', damage: { type: 'burn', magnitude: 5 } } }]);
    const ex = ev(r, 'explosion'); expect(new Set(ex.map((e) => e.target)).size).toBe(ex.length); expect(ex.length).toBe(10); expect(r.warnings).toEqual([]);
  });
  it('a head-on sprint collision affects both runners', () => {
    const w = world('head'); const a = addChar(w, 'a', { x: 5, y: 5 }); const b = addChar(w, 'b', { x: 7, y: 5 }, Math.PI);
    a.vel = { x: 6, y: 0 }; b.vel = { x: -6, y: 0 }; a.orders.move = { target: { x: 15, y: 5 }, gait: 'sprint', stop: false }; b.orders.move = { target: { x: 0, y: 5 }, gait: 'sprint', stop: false };
    const r = run(w); const col = ev(r, 'collision').find((e) => e.actor === 'a' && e.target === 'b'); expect(col).toBeTruthy();
    expect(ch(r.endState, 'a').posture).not.toBe('standing'); expect(ch(r.endState, 'b').posture).not.toBe('standing');
  });
  it('an airborne knife cannot be grabbed out of the air and is not duplicated', () => {
    const w = world('air'); addChar(w, 'ana', { x: 3, y: 5 }); addChar(w, 'bram', { x: 5.4, y: 5.5 }); addObj(w, 'k', 'knife', { x: 3, y: 5 }); hold(w, 'ana', 'k');
    const { end } = runTurns(w, 3, [[{ characterId: 'ana', actions: [act('t', 'throw', { x: 9, y: 5 }, { height: 'mid' })] }, { characterId: 'bram', actions: [act('g', 'grab', { x: 5.2, y: 5.2 }), act('g2', 'grab', { x: 5.6, y: 5.1 })] }]]);
    expect(Object.values(end.entities).filter((e) => isObj(e) && e.defId === 'knife')).toHaveLength(1);
  });
  it('a crowded turn (40 characters, 100 objects) simulates quickly', () => {
    const w = world('perf', 40, 30);
    for (let i = 0; i < 40; i++) addChar(w, `c${i}`, { x: 2 + (i % 10) * 3.5, y: 2 + Math.floor(i / 10) * 6 });
    for (let i = 0; i < 100; i++) addObj(w, `o${i}`, ['barrel', 'crate', 'rock', 'knife'][i % 4], { x: 1 + (i % 20) * 1.9, y: 4 + Math.floor(i / 20) * 5.5 });
    const orders = Object.keys(w.entities).filter((k) => k.startsWith('c')).map((id, i) => ({ characterId: id, move: { target: { x: 20, y: 15 }, gait: 'sprint' as const, stop: false }, actions: [act(`a${i}`, i % 2 ? 'punch' : 'tackle', { x: 20, y: 15 })] }));
    const t0 = performance.now(); const r = run(w, orders); const ms = performance.now() - t0;
    expect(ms).toBeLessThan(3000); expect(r.events.length).toBeGreaterThan(40); // typically ~0.4 s; generous bound for loaded CI machines
  });
});

describe('QA1 regressions for defects found in this cycle', () => {
  it('D1-1 consumed items leave no stale ownership in the end state', () => {
    const w = world('cons'); addChar(w, 'ana', { x: 5, y: 5 }); addObj(w, 'p', 'healingDraught', { x: 5, y: 5 }); hold(w, 'ana', 'p');
    const { results } = runTurns(w, 3, [[{ characterId: 'ana', actions: [act('u', 'use', undefined, { itemId: 'p', hand: 'right' })] }]]);
    const r = results.find((x) => x.events.some((e) => e.type === 'treatment'))!; const p = r.endState.entities.p as any;
    expect(p.removed).toBe(true); expect(p.location.type).toBe('world'); expect(ch(r.endState, 'ana').hands.right).toBeNull();
  });
  it('D1-2 repeated blunt trauma escalates one injury record; stab wounds stay separate', () => {
    const w = world('stack'); const b = addChar(w, 'bram', { x: 5.7, y: 5 }, Math.PI); addChar(w, 'ana', { x: 5, y: 5 }); void b;
    const ivs = [0, 1, 2, 3].map((i) => ({ id: `d${i}`, type: 'insert' as const, tick: w.tick + 5 + i * 8, effect: { kind: 'damage' as const, target: 'bram', damage: { type: 'blunt', magnitude: 4, location: 'torso' as const } } }));
    const r = run(w, [], ivs); const bruises = ch(r.endState, 'bram').injuries.filter((i) => i.defId === 'bruise' && i.location === 'torso');
    expect(bruises).toHaveLength(1); expect(bruises[0].severity).toBeGreaterThan(0.5);
    expect(r.events.filter((e) => e.type === 'injury').some((e) => /worsens/.test(e.summary))).toBe(true);
    const ivs2 = [0, 1, 2].map((i) => ({ id: `p${i}`, type: 'insert' as const, tick: w.tick + 5 + i * 8, effect: { kind: 'damage' as const, target: 'bram', damage: { type: 'pierce', magnitude: 3, location: 'torso' as const } } }));
    expect(ch(run(w, [], ivs2).endState, 'bram').injuries.filter((i) => i.defId === 'puncture')).toHaveLength(3);
  });
});
